require("dotenv").config();

const path = require("path");
const crypto = require("crypto");
const express = require("express");
const nodemailer = require("nodemailer");

const app = express();
const PORT = process.env.PORT || 3000;

const EMAIL_USER = process.env.EMAIL_USER;
const EMAIL_PASS = process.env.EMAIL_PASS;
const EMAIL_FROM_NAME = process.env.EMAIL_FROM_NAME || "APUYA: DSS";

// Supabase (optional): lets a verified reset code really change the user's password.
// The service-role key is powerful. It stays here on the server and is never sent to the browser.
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const supabaseReady = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
const MIN_PASSWORD_LENGTH = 6;

function supabaseHeaders() {
  return {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
  };
}

async function findSupabaseUser(email) {
  // Prefer the profile index when it is available. This avoids scanning every
  // Auth user and still verifies the email against the Auth record itself.
  try {
    const profileUrl = new URL(`${SUPABASE_URL}/rest/v1/profiles`);
    profileUrl.searchParams.set("select", "id,email");
    profileUrl.searchParams.set("email", `eq.${email}`);
    const profileRes = await fetch(profileUrl, { headers: supabaseHeaders() });
    if (profileRes.ok) {
      const profiles = await profileRes.json();
      const profile = profiles.find(
        (row) => String(row.email || "").trim().toLowerCase() === email
      );
      if (profile && profile.id) {
        const userRes = await fetch(
          `${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(profile.id)}`,
          { headers: supabaseHeaders() }
        );
        if (userRes.ok) {
          const body = await userRes.json();
          const user = body.user || body;
          if (String(user.email || "").trim().toLowerCase() === email) return user;
        }
      }
    }
  } catch (err) {
    // Fall back to the Auth user list if the profile email column is not set up.
  }

  for (let page = 1; page <= 10; page += 1) {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?page=${page}&per_page=1000`, {
      headers: supabaseHeaders(),
    });
    if (!res.ok) throw new Error(`Supabase user lookup failed (${res.status})`);
    const body = await res.json();
    const users = Array.isArray(body.users) ? body.users : [];
    const found = users.find((u) => String(u.email || "").toLowerCase() === email);
    if (found) return found;
    if (users.length < 1000) return null;
  }
  return null;
}

async function findSupabaseProfile(userId) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id`,
    { headers: supabaseHeaders() }
  );
  if (!res.ok) throw new Error(`Supabase profile lookup failed (${res.status})`);
  const profiles = await res.json();
  return profiles[0] || null;
}

async function setSupabasePassword(userId, password) {
  // email_confirm: the person just proved they own this inbox by entering the emailed code,
  // so an account still showing "Waiting for verification" can sign in after the reset.
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
    method: "PUT",
    headers: supabaseHeaders(),
    body: JSON.stringify({ password, email_confirm: true }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.msg || body.message || `Supabase password update failed (${res.status})`);
  }
}

const CODE_TTL_MS = 10 * 60 * 1000; // codes are valid for 10 minutes
const MAX_VERIFY_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 30 * 1000; // minimum gap between code requests

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// In-memory store (data-holder mode: no database yet).
// email -> { codeHash, expiresAt, attempts, lastSentAt }
const resetCodes = new Map();

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

let transporter = null;

function getTransporter() {
  if (!EMAIL_USER || !EMAIL_PASS) return null;
  if (!transporter) {
    // Gmail by default. EMAIL_HOST / EMAIL_PORT let you use another SMTP server instead.
    const options = process.env.EMAIL_HOST
      ? {
          host: process.env.EMAIL_HOST,
          port: Number(process.env.EMAIL_PORT) || 587,
          secure: Number(process.env.EMAIL_PORT) === 465,
          auth: { user: EMAIL_USER, pass: EMAIL_PASS },
        }
      : { service: "gmail", auth: { user: EMAIL_USER, pass: EMAIL_PASS } };
    transporter = nodemailer.createTransport(options);
  }
  return transporter;
}

function generateCode() {
  return String(crypto.randomInt(100000, 1000000));
}

// Codes are kept only as hashes, and compared in constant time.
function hashCode(email, code) {
  return crypto.createHash("sha256").update(`${email}:${code}`).digest();
}

function codeMatches(email, code, storedHash) {
  const given = hashCode(email, code);
  return given.length === storedHash.length && crypto.timingSafeEqual(given, storedHash);
}

// Light per-IP limiter for the reset endpoints (in memory, resets on restart).
const ipHits = new Map();
function limitByIp(max, windowMs) {
  return (req, res, next) => {
    const now = Date.now();
    const key = `${req.ip}:${req.path}`;
    const hit = ipHits.get(key);
    if (!hit || now > hit.resetAt) {
      ipHits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    hit.count += 1;
    if (hit.count > max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((hit.resetAt - now) / 1000));
      res.set("Retry-After", String(retryAfterSeconds));
      const retryAfterMinutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
      return res.status(429).json({
        ok: false,
        message: `For security, please wait about ${retryAfterMinutes} minute(s) before requesting another reset code.`,
      });
    }
    return next();
  };
}

function buildEmail(toEmail, code) {
  const subject = "Your APUYA: DSS password reset code";
  const text =
    `We received a request to reset the password for ${toEmail}.\n\n` +
    `Your verification code is: ${code}\n\n` +
    `This code expires in 10 minutes. If you did not request this, you can ignore this email.`;

  const html = `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;color:#1f2937">
    <div style="background:#267C76;color:#fff;padding:16px 20px;border-radius:8px 8px 0 0">
      <div style="font-size:18px;font-weight:700">APUYA: DSS</div>
    </div>
    <div style="border:1px solid #e5e7eb;border-top:none;padding:22px 20px;border-radius:0 0 8px 8px">
      <p style="margin:0 0 12px">We received a request to reset the password for <strong>${toEmail}</strong>.</p>
      <p style="margin:0 0 8px">Your verification code is:</p>
      <div style="font-size:30px;font-weight:800;letter-spacing:8px;color:#267C76;margin:6px 0 16px">${code}</div>
      <p style="margin:0;color:#6b7280;font-size:13px">This code expires in 10 minutes. If you did not request this, you can safely ignore this email.</p>
    </div>
  </div>`;

  return { subject, text, html };
}

app.post("/api/forgot-password/request", limitByIp(30, 15 * 60 * 1000), async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();

  if (!EMAIL_PATTERN.test(email)) {
    return res.status(400).json({ ok: false, message: "Please enter a valid email address." });
  }

  const mailer = getTransporter();
  if (!mailer) {
    return res.status(503).json({
      ok: false,
      message: "Email service is not configured yet. Please set EMAIL_USER and EMAIL_PASS.",
    });
  }

  // Only registered accounts get a code. The reply looks the same either way,
  // so nobody can use this form to find out which emails have an account.
  if (supabaseReady) {
    try {
      const user = await findSupabaseUser(email);
      if (!user) {
        console.info("[APUYA] Password reset skipped: no matching Supabase Auth account.");
        return res.json({ ok: true, message: "A 6-digit verification code has been sent to your email." });
      }
    } catch (err) {
      console.error("[APUYA] Supabase lookup failed:", err && err.message ? err.message : err);
      return res.status(502).json({ ok: false, message: "We couldn't check your account right now. Please try again." });
    }
  }

  const existing = resetCodes.get(email);
  if (existing && Date.now() - existing.lastSentAt < RESEND_COOLDOWN_MS) {
    const wait = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - existing.lastSentAt)) / 1000);
    return res.status(429).json({
      ok: false,
      message: `Please wait ${wait} second(s) before requesting another code.`,
    });
  }

  const code = generateCode();
  const { subject, text, html } = buildEmail(email, code);

  try {
    await mailer.sendMail({
      from: `"${EMAIL_FROM_NAME}" <${EMAIL_USER}>`,
      to: email,
      subject,
      text,
      html,
    });

    resetCodes.set(email, {
      codeHash: hashCode(email, code),
      expiresAt: Date.now() + CODE_TTL_MS,
      attempts: 0,
      lastSentAt: Date.now(),
    });

    return res.json({ ok: true, message: "A 6-digit verification code has been sent to your email." });
  } catch (err) {
    console.error("[APUYA] Failed to send email:", err && err.message ? err.message : err);
    return res.status(502).json({
      ok: false,
      message: "We couldn't send the email right now. Please try again in a moment.",
    });
  }
});

app.post("/api/forgot-password/verify", limitByIp(20, 15 * 60 * 1000), async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const code = String(req.body.code || "").trim();
  const newPassword = String(req.body.newPassword || "");

  const entry = resetCodes.get(email);
  if (!entry) {
    return res.status(400).json({ ok: false, message: "No active code. Please request a new one." });
  }

  if (Date.now() > entry.expiresAt) {
    resetCodes.delete(email);
    return res.status(400).json({ ok: false, message: "Your code has expired. Please request a new one." });
  }

  entry.attempts += 1;
  if (entry.attempts > MAX_VERIFY_ATTEMPTS) {
    resetCodes.delete(email);
    return res.status(429).json({ ok: false, message: "Too many attempts. Please request a new code." });
  }

  if (!/^\d{6}$/.test(code) || !codeMatches(email, code, entry.codeHash)) {
    return res.status(400).json({ ok: false, message: "Incorrect code. Please check and try again." });
  }

  // Code is correct.
  if (supabaseReady) {
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ ok: false, message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    }
    try {
      const user = await findSupabaseUser(email);
      if (!user) {
        resetCodes.delete(email);
        return res.status(400).json({ ok: false, message: "No active code. Please request a new one." });
      }
      await setSupabasePassword(user.id, newPassword);
    } catch (err) {
      console.error("[APUYA] Could not update password:", err && err.message ? err.message : err);
      return res.status(502).json({ ok: false, message: "We couldn't update your password right now. Please try again." });
    }
  }

  // Without Supabase (offline demo) the code is verified but no password is stored.
  resetCodes.delete(email);
  return res.json({ ok: true, message: "Code verified. Your password has been reset." });
});

// ---------------------------------------------------------------------
// Staff account management (owner only). Uses the service-role key, so it
// lives on the server. The caller must send their Supabase access token.
// ---------------------------------------------------------------------
const STAFF_ROLES = ["owner", "branch_manager", "inventory_checker"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireOwner(req, res, next) {
  if (!supabaseReady) {
    return res.status(503).json({ ok: false, message: "Supabase is not configured on the server (see .env)." });
  }
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return res.status(401).json({ ok: false, message: "Please sign in again." });

  try {
    const who = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}` },
    });
    if (!who.ok) return res.status(401).json({ ok: false, message: "Your session expired. Please sign in again." });
    const user = await who.json();

    const prof = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`, {
      headers: supabaseHeaders(),
    });
    const rows = prof.ok ? await prof.json() : [];
    if (!rows.length || rows[0].role !== "owner") {
      return res.status(403).json({ ok: false, message: "Only the Business Owner can manage accounts." });
    }
    req.callerId = user.id;
    return next();
  } catch (err) {
    console.error("[APUYA] owner check failed:", err && err.message ? err.message : err);
    return res.status(502).json({ ok: false, message: "We couldn't verify your account right now. Please try again." });
  }
}

app.post("/api/admin/users", requireOwner, async (req, res) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const role = String(req.body.role || "");
  const branch = String(req.body.branch || "").trim().slice(0, 40);
  const password = String(req.body.password || "");

  if (name.length < 2 || name.length > 60) return res.status(400).json({ ok: false, message: "Please enter the person's full name." });
  if (!EMAIL_PATTERN.test(email)) return res.status(400).json({ ok: false, message: "Please enter a valid email address." });
  if (!STAFF_ROLES.includes(role) || role === "owner") return res.status(400).json({ ok: false, message: "Choose Branch Manager or Inventory Checker." });
  if (password && password.length < 8) return res.status(400).json({ ok: false, message: "Password must be at least 8 characters." });

  try {
    let user = await findSupabaseUser(email);
    let createdAuthUser = false;

    if (user && await findSupabaseProfile(user.id)) {
      return res.status(409).json({ ok: false, message: "An account with that email already exists." });
    }

    if (!user) {
      if (password.length < 8) {
        return res.status(400).json({ ok: false, message: "A temporary password of at least 8 characters is required for a new account." });
      }

      const created = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
        method: "POST",
        headers: supabaseHeaders(),
        body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: name } }),
      });
      user = await created.json().catch(() => ({}));

      if (!created.ok || !user.id) {
        const msg = String(user.msg || user.message || "");
        const duplicate = /already|registered|exists/i.test(msg);
        if (!duplicate) {
          return res.status(400).json({ ok: false, message: msg || "Could not create the account." });
        }

        // The Auth account may have been created manually. Reuse it only when
        // it has no app profile yet; never change its existing password.
        user = await findSupabaseUser(email);
        if (!user || await findSupabaseProfile(user.id)) {
          return res.status(409).json({ ok: false, message: "An account with that email already exists." });
        }
      } else {
        createdAuthUser = true;
      }
    }

    const profile = await fetch(`${SUPABASE_URL}/rest/v1/profiles`, {
      method: "POST",
      headers: { ...supabaseHeaders(), Prefer: "return=minimal" },
      body: JSON.stringify({ id: user.id, full_name: name, email, role, branch: branch || null }),
    });
    if (!profile.ok) {
      // Roll back only accounts this request created; preserve manually added Auth users.
      if (createdAuthUser) {
        await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${user.id}`, { method: "DELETE", headers: supabaseHeaders() }).catch(() => {});
      }
      const message = createdAuthUser
        ? "Could not save the staff profile. The new Auth account was removed."
        : "Could not save the staff profile. The existing Auth account was preserved.";
      return res.status(502).json({ ok: false, message });
    }
    return res.json({ ok: true, id: user.id });
  } catch (err) {
    console.error("[APUYA] create user failed:", err && err.message ? err.message : err);
    return res.status(502).json({ ok: false, message: "We couldn't create the account right now. Please try again." });
  }
});

app.delete("/api/admin/users/:id", requireOwner, async (req, res) => {
  const id = String(req.params.id || "");
  if (!UUID_PATTERN.test(id)) return res.status(400).json({ ok: false, message: "Invalid account." });
  if (id === req.callerId) return res.status(400).json({ ok: false, message: "You can't remove your own account." });

  try {
    const target = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${id}&select=role`, { headers: supabaseHeaders() });
    const rows = target.ok ? await target.json() : [];
    if (!rows.length) return res.status(404).json({ ok: false, message: "That account was not found." });
    if (rows[0].role === "owner") return res.status(400).json({ ok: false, message: "The owner account can't be removed." });

    const del = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: supabaseHeaders() });
    if (!del.ok) return res.status(502).json({ ok: false, message: "Could not remove the account. Please try again." });
    return res.json({ ok: true });
  } catch (err) {
    console.error("[APUYA] remove user failed:", err && err.message ? err.message : err);
    return res.status(502).json({ ok: false, message: "We couldn't remove the account right now. Please try again." });
  }
});

app.put("/api/admin/users/:id/suspension", requireOwner, async (req, res) => {
  const id = String(req.params.id || "");
  const suspended = req.body && req.body.suspended;
  if (!UUID_PATTERN.test(id)) return res.status(400).json({ ok: false, message: "Invalid account." });
  if (typeof suspended !== "boolean") return res.status(400).json({ ok: false, message: "Choose whether to suspend or restore this account." });
  if (id === req.callerId) return res.status(400).json({ ok: false, message: "You can't suspend your own account." });

  try {
    const targetUrl = SUPABASE_URL + "/rest/v1/profiles?id=eq." + encodeURIComponent(id) + "&select=role,is_suspended";
    const target = await fetch(targetUrl, { headers: supabaseHeaders() });
    const rows = target.ok ? await target.json() : [];
    if (!target.ok) return res.status(502).json({ ok: false, message: "Could not check the account. Confirm the user-suspension SQL migration has been applied." });
    if (!rows.length) return res.status(404).json({ ok: false, message: "That account was not found." });
    if (rows[0].role === "owner") return res.status(400).json({ ok: false, message: "The Business Owner account can't be suspended here." });
    if (Boolean(rows[0].is_suspended) === suspended) return res.json({ ok: true, suspended });

    const profileUrl = SUPABASE_URL + "/rest/v1/profiles?id=eq." + encodeURIComponent(id);
    const profileUpdate = await fetch(profileUrl, {
      method: "PATCH",
      headers: { ...supabaseHeaders(), Prefer: "return=minimal" },
      body: JSON.stringify({ is_suspended: suspended }),
    });
    if (!profileUpdate.ok) return res.status(502).json({ ok: false, message: "Could not update account status. Confirm the user-suspension SQL migration has been applied." });

    const authUpdate = await fetch(SUPABASE_URL + "/auth/v1/admin/users/" + encodeURIComponent(id), {
      method: "PUT",
      headers: supabaseHeaders(),
      body: JSON.stringify({ ban_duration: suspended ? "876000h" : "none" }),
    });
    if (!authUpdate.ok) {
      await fetch(profileUrl, {
        method: "PATCH",
        headers: { ...supabaseHeaders(), Prefer: "return=minimal" },
        body: JSON.stringify({ is_suspended: !suspended }),
      }).catch(() => {});
      return res.status(502).json({ ok: false, message: suspended
        ? "Could not block this account in Supabase Auth. Its profile status was rolled back."
        : "Could not restore this account in Supabase Auth. Its suspended status was kept." });
    }
    return res.json({ ok: true, suspended });
  } catch (err) {
    console.error("[APUYA] account suspension update failed:", err && err.message ? err.message : err);
    return res.status(502).json({ ok: false, message: "We couldn't update the account status right now. Please try again." });
  }
});

// Return JSON (not an HTML page) for bad requests or unexpected errors.
app.use((err, req, res, next) => {
  if (err && err.type === "entity.parse.failed") {
    return res.status(400).json({ ok: false, message: "Invalid request format." });
  }
  console.error("[APUYA] Unhandled server error:", err && err.message ? err.message : err);
  res.status(500).json({ ok: false, message: "Server error. Please try again." });
});

app.listen(PORT, () => {
  console.log(`APUYA: DSS running at http://localhost:${PORT}`);
  if (!supabaseReady) {
    console.warn("[APUYA] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set: password reset will not change real passwords.");
  }
  if (!EMAIL_USER || !EMAIL_PASS) {
    console.warn("[APUYA] EMAIL_USER / EMAIL_PASS not set. Create a .env file (see .env.example) to enable email sending.");
  }
});
