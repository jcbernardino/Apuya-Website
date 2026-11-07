// APUYA: DSS - reset-password page.
// Opened from a Supabase password-recovery link. Supabase puts a one-time token in the
// address; the Supabase library turns it into a short session that may only be used to
// choose a new password.
(function () {
  const MIN_PASSWORD_LENGTH = 6;
  const CHECK_TIMEOUT_MS = 4000;

  const $ = (id) => document.getElementById(id);
  const states = ["stateChecking", "stateForm", "stateDone", "stateInvalid"];

  function show(id) {
    states.forEach((s) => { $(s).hidden = s !== id; });
    if (id === "stateForm") window.setTimeout(() => $("newPassword").focus(), 30);
  }

  function fail(message) {
    if (message) $("invalidMessage").textContent = message;
    show("stateInvalid");
  }

  // Read this before the Supabase library clears the address.
  const hash = window.location.hash || "";
  const hashParams = new URLSearchParams(hash.replace(/^#/, ""));
  const linkError = hashParams.get("error_description") || hashParams.get("error");
  const looksLikeRecovery = hashParams.get("type") === "recovery";

  const cfg = window.APUYA_CONFIG || {};
  const configured =
    cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
    !/YOUR-|your-|xxxx/i.test(cfg.SUPABASE_URL + cfg.SUPABASE_ANON_KEY);

  if (!configured || !window.supabase || !window.supabase.createClient) {
    fail("Supabase isn't connected, so this link can't be used. Please contact the administrator.");
    return;
  }
  if (linkError) {
    fail("This reset link is invalid or has expired. Please request a new one from the login page.");
    return;
  }

  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  let ready = false;

  function showForm(session) {
    if (ready) return;
    ready = true;
    const email = session && session.user && session.user.email;
    if (email) $("resetFor").textContent = "Choose a new password for " + email + ".";
    show("stateForm");
  }

  // Supabase signals a valid recovery link with this event.
  sb.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") showForm(session);
  });

  // Fallback if the event fired before we were listening.
  window.setTimeout(async () => {
    if (ready) return;
    const { data } = await sb.auth.getSession();
    if (data && data.session && looksLikeRecovery) showForm(data.session);
    else if (!ready) fail();
  }, CHECK_TIMEOUT_MS);

  // ---------- form ----------
  function setError(inputId, errorId, message) {
    const err = $(errorId);
    const input = $(inputId);
    err.textContent = message || "";
    err.classList.toggle("is-visible", Boolean(message));
    input.classList.toggle("has-error", Boolean(message));
    input.setAttribute("aria-invalid", message ? "true" : "false");
  }

  $("newPassword").addEventListener("input", () => setError("newPassword", "newPasswordError", ""));
  $("confirmPassword").addEventListener("input", () => setError("confirmPassword", "confirmPasswordError", ""));

  document.querySelectorAll("[data-toggle-password]").forEach((btn) => {
    const input = $(btn.getAttribute("data-toggle-password"));
    btn.addEventListener("click", () => {
      const hidden = input.type === "password";
      input.type = hidden ? "text" : "password";
      btn.querySelector("use").setAttribute("href", hidden ? "#icon-eye-off" : "#icon-eye");
      btn.setAttribute("aria-pressed", hidden ? "true" : "false");
    });
  });

  $("resetForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const status = $("resetStatus");
    status.textContent = "";

    const pass = $("newPassword").value;
    const confirm = $("confirmPassword").value;
    let valid = true;

    if (!pass) { setError("newPassword", "newPasswordError", "New password is required."); valid = false; }
    else if (pass.length < MIN_PASSWORD_LENGTH) { setError("newPassword", "newPasswordError", "Password must be at least " + MIN_PASSWORD_LENGTH + " characters."); valid = false; }
    if (!confirm) { setError("confirmPassword", "confirmPasswordError", "Please confirm your new password."); valid = false; }
    else if (confirm !== pass) { setError("confirmPassword", "confirmPasswordError", "Passwords do not match."); valid = false; }
    if (!valid) return;

    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = "Resetting...";

    const { error } = await sb.auth.updateUser({ password: pass });

    if (error) {
      btn.disabled = false;
      btn.textContent = "Reset Password";
      const same = /different from the old|same as/i.test(error.message || "");
      status.style.color = "#b23a3a";
      status.textContent = same
        ? "Your new password must be different from your old one."
        : error.message || "Couldn't reset your password. Please try again.";
      return;
    }

    // End the temporary recovery session so the person signs in fresh with the new password.
    await sb.auth.signOut();
    show("stateDone");
  });
})();
