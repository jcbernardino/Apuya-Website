require("dotenv").config();

const EMAIL = String(process.env.OWNER_EMAIL || process.argv[2] || "").trim().toLowerCase();
const NAME = String(process.env.OWNER_NAME || process.argv[3] || "Business Owner").trim();

const url = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const h = { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" };

async function save(row) {
  return fetch(url + "/rest/v1/profiles", {
    method: "POST",
    headers: { ...h, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(row),
  });
}

(async () => {
  if (!EMAIL) {
    console.log("Missing owner email. Set OWNER_EMAIL in .env or pass: node make-owner.js <email> [full name]");
    process.exitCode = 1;
    return;
  }
  if (!url || !key) return console.log("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env");
  const res = await fetch(url + "/auth/v1/admin/users?per_page=1000", { headers: h });
  if (!res.ok) return console.log("Could not read users. Is the service_role key correct?", res.status);
  const { users } = await res.json();
  const user = users.find((u) => (u.email || "").toLowerCase() === EMAIL);
  if (!user) return console.log("No user with that email in Authentication > Users.");

  let r = await save({ id: user.id, full_name: NAME, email: EMAIL, role: "owner" });
  if (!r.ok) r = await save({ id: user.id, full_name: NAME, role: "owner" }); // older tables without the email column
  console.log(r.ok ? "Done! Owner profile saved for " + EMAIL : "Failed: " + r.status + " " + (await r.text()));
})();