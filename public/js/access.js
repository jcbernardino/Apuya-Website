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
    "ims-integration.html": ["ims_sync"],
    
    "reports-management.html": ["reports"],
    "user-security.html": ["user_management"],
  };
  const NAV_FEATURES = Object.assign({}, PAGES, { "IMS Integration & Validation": ["ims_sync"] });
  const LANDING_ORDER = ["dashboard.html", "ims-integration.html", "strategic-analytics.html", "inventory-tanks.html", "reports-management.html", "user-security.html"];


  let allowed = null; // null = not loaded -> everything allowed (offline demo mode)
  let role = null;

  function can(feature) {
    return allowed === null ? true : Boolean(allowed[feature]);
  }
  function canAny(features) {
    return features.some(can);
  }

  function canWriteInventoryRecords() {
    return role === "inventory_checker";
  }

  function hasCachedPermissions(snapshot, expectedRole) {
    return Boolean(
      snapshot &&
      snapshot.role === expectedRole &&
      snapshot.allowed &&
      Data.FEATURES.every((feature) => typeof snapshot.allowed[feature] === "boolean")
    );
  }

  function currentPage() {
    const p = window.location.pathname.split("/").pop();
    return p || "index.html";
  }

  function waitForDomReady() {
    if (document.readyState !== "loading") return Promise.resolve();
    return new Promise((resolve) => {
      document.addEventListener("DOMContentLoaded", resolve, { once: true });
    });
  }

  function apply(root) {
    const scope = root && typeof root.querySelectorAll === "function" ? root : document;

    // Apply the same role limits to the shell and to module pages rendered in an iframe.
    scope.querySelectorAll(".sidebar .nav-item").forEach((a) => {
      const href = (a.getAttribute("href") || "").split("?")[0];
      const soon = a.getAttribute("data-soon");
      const features = NAV_FEATURES[href] || (soon && NAV_FEATURES[soon]);
      if (features) a.hidden = !canAny(features);
    });
    // Sections tied to one feature
    scope.querySelectorAll("[data-feature]").forEach((el) => {
      el.hidden = !can(el.getAttribute("data-feature"));
    });
  }

  async function loadPermissions(user, cachedSnapshot) {
    const nextRole = user.role;
    let nextAllowed = {};

    if (nextRole === "owner") {
      Data.FEATURES.forEach((feature) => (nextAllowed[feature] = true));
    } else if (hasCachedPermissions(cachedSnapshot, nextRole)) {
      Data.FEATURES.forEach((feature) => {
        nextAllowed[feature] = cachedSnapshot.allowed[feature];
      });
    } else {
      const rows = await Data.permissions.list();
      Data.FEATURES.forEach((feature) => (nextAllowed[feature] = false));
      rows.filter((row) => row.role === nextRole)
        .forEach((row) => (nextAllowed[row.feature] = row.allowed));
    }

    // Only the owner may open User Access & Security, regardless of cached or database rows.
    if (nextRole !== "owner") nextAllowed.user_management = false;

    role = nextRole;
    allowed = nextAllowed;
    return snapshot();
  }

  function redirectIfPageIsForbidden() {
    const page = currentPage();
    const needed = PAGES[page];
    if (!needed || canAny(needed)) return false;

    const target = LANDING_ORDER.find((candidate) => canAny(PAGES[candidate]));
    if (!target || target === page) return false;

    try {
      window.sessionStorage.setItem("apuya.noaccess", "1");
    } catch (err) {
      /* ignore */
    }

    try {
      const routerWindow = window === window.top ? window : window.top;
      const router = routerWindow.ApuyaNavigator;
      if (router && typeof router.navigate === "function") {
        void router.navigate(target);
      } else {
        window.location.replace(target);
      }
    } catch (err) {
      window.location.replace(target);
    }
    return true;
  }

  async function refresh(user) {
    const nextSnapshot = await loadPermissions(user, null);
    apply();
    redirectIfPageIsForbidden();
    return nextSnapshot;
  }

  let permissionWatchUser = null;
  let permissionUnsubscribe = null;

  function refreshWatchedPermissions() {
    if (!permissionWatchUser) return;
    void refresh(permissionWatchUser).catch((err) => {
      console.warn("[APUYA] Could not refresh role permissions.", err);
    });
  }

  function watchPermissions(user) {
    if (user.role === "owner" || !Data.permissions || typeof Data.permissions.subscribe !== "function") return;
    if (permissionWatchUser && permissionWatchUser.id === user.id) return;

    if (permissionUnsubscribe) permissionUnsubscribe();
    permissionWatchUser = user;
    permissionUnsubscribe = Data.permissions.subscribe(refreshWatchedPermissions);
  }

  window.addEventListener("focus", refreshWatchedPermissions);
  window.addEventListener("online", refreshWatchedPermissions);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshWatchedPermissions();
  });

  async function loadInitialPermissions(user, cachedSnapshot) {
    if (Data.mode !== "supabase" || window !== window.top) {
      return loadPermissions(user, cachedSnapshot);
    }

    try {
      // A top-level reload must start from the current owner settings, not an old handoff snapshot.
      return await loadPermissions(user, null);
    } catch (err) {
      if (!hasCachedPermissions(cachedSnapshot, user.role)) throw err;
      console.warn("[APUYA] Using the last verified role permissions while offline.", err);
      return loadPermissions(user, cachedSnapshot);
    }
  }

  // Load permissions once signed in, then keep already-open BM/IC sessions in sync.
  async function init(user, cachedSnapshot) {
    await loadInitialPermissions(user, cachedSnapshot);
    if (redirectIfPageIsForbidden()) return false;

    await waitForDomReady();
    apply();
    try {
      if (window.sessionStorage.getItem("apuya.noaccess")) {
        window.sessionStorage.removeItem("apuya.noaccess");
        if (window.Portal) Portal.toast("Your role doesn't have access to that page.", 5000);
      }
    } catch (err) {
      /* ignore */
    }
    watchPermissions(user);
    return true;
  }

  function snapshot() {
    if (allowed === null || !role) return null;
    return { role: role, allowed: Object.assign({}, allowed) };
  }

  return { init: init, refresh: refresh, can: can, canAny: canAny, canWriteInventoryRecords: canWriteInventoryRecords, apply: apply, snapshot: snapshot, get role() { return role; } };
})();
