// APUYA: DSS - role based access (RBAC) in the browser.
// Hides the menu items and sections a role may not use, and sends people away from pages
// they may not open. The database enforces the same rules (see supabase/access-security.sql),
// so this is convenience, not the only protection.

window.Access = (function () {
  "use strict";

  // Page -> the features that open it (any one is enough).
  const PAGES = {
    "dashboard.html": ["kpi_dashboard"],
    "strategic-analytics.html": ["demand_forecast", "kmeans_clustering", "decision_recs"],
    "inventory-tanks.html": ["tank_tracking", "trip_accountability"],
    "reports-management.html": ["reports"],
    "user-security.html": ["user_management"],
  };
  const NAV_FEATURES = Object.assign({}, PAGES, { "IMS Integration & Validation": ["ims_sync"] });
  const LANDING_ORDER = ["dashboard.html", "strategic-analytics.html", "inventory-tanks.html", "reports-management.html", "user-security.html"];

  let allowed = null; // null = not loaded -> everything allowed (offline demo mode)
  let role = null;

  function can(feature) {
    return allowed === null ? true : Boolean(allowed[feature]);
  }
  function canAny(features) {
    return features.some(can);
  }

  function currentPage() {
    const p = window.location.pathname.split("/").pop();
    return p || "index.html";
  }

  function whenDom(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
    else fn();
  }

  function apply() {
    // Menu items
    document.querySelectorAll(".sidebar .nav-item").forEach((a) => {
      const href = (a.getAttribute("href") || "").split("?")[0];
      const soon = a.getAttribute("data-soon");
      const features = NAV_FEATURES[href] || (soon && NAV_FEATURES[soon]);
      if (features && !canAny(features)) a.hidden = true;
    });
    // Sections tied to one feature
    document.querySelectorAll("[data-feature]").forEach((el) => {
      if (!can(el.getAttribute("data-feature"))) el.hidden = true;
    });
  }

  // Called by js/data.js once the person is signed in. Returns a promise that never settles
  // when it redirects, so the page stays hidden while the browser navigates away.
  async function init(user) {
    role = user.role;
    if (role === "owner") {
      allowed = {};
      Data.FEATURES.forEach((f) => (allowed[f] = true));
    } else {
      const rows = await Data.permissions.list();
      allowed = {};
      Data.FEATURES.forEach((f) => (allowed[f] = false));
      rows.filter((r) => r.role === role).forEach((r) => (allowed[r.feature] = r.allowed));
    }

    const page = currentPage();
    const needed = PAGES[page];
    if (needed && !canAny(needed)) {
      const target = LANDING_ORDER.find((p) => canAny(PAGES[p]));
      if (target && target !== page) {
        try {
          window.sessionStorage.setItem("apuya.noaccess", "1");
        } catch (err) {
          /* ignore */
        }
        window.location.replace(target);
        return new Promise(() => {});
      }
    }

    whenDom(() => {
      apply();
      try {
        if (window.sessionStorage.getItem("apuya.noaccess")) {
          window.sessionStorage.removeItem("apuya.noaccess");
          if (window.Portal) Portal.toast("Your role doesn't have access to that page.", 5000);
        }
      } catch (err) {
        /* ignore */
      }
    });
  }

  return { init: init, can: can, canAny: canAny, apply: apply, get role() { return role; } };
})();
