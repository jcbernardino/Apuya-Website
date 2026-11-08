// APUYA: DSS - Supabase connection.
// Fill in BOTH values from: Supabase Dashboard > Project Settings > API
//   SUPABASE_URL       e.g. https://abcdxyz.supabase.co
//   SUPABASE_ANON_KEY  the "anon" / "publishable" public key (safe to put here)
// NEVER put the service_role key in this file. It belongs only in the server .env.
//
// Leave the placeholders as they are to run in offline demo mode
// (data is then saved in this browser only).
window.APUYA_CONFIG = {
  SUPABASE_URL: "https://afvqcecvjtctszihvbwe.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_UuH7tLEh_UKbxVruIYV7ew_SZY4C5pz",
};

// Warm the configured API origin before auth requests begin.
(function preconnectSupabase() {
  const url = window.APUYA_CONFIG && window.APUYA_CONFIG.SUPABASE_URL;
  if (!url || !/^https:\/\//i.test(url) || /YOUR_/i.test(url)) return;

  try {
    const hint = document.createElement("link");
    hint.rel = "preconnect";
    hint.href = new URL(url).origin;
    hint.crossOrigin = "anonymous";
    document.head.appendChild(hint);
  } catch (error) {
    // An optional connection hint must not block app startup.
  }
})();

