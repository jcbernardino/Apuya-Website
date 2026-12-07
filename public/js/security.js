// APUYA: DSS - User Access & Security.
// Role permission switches (RBAC), staff accounts, and the system activity log (audit trail).
// Data comes from Supabase, or from this browser in offline demo mode.

(function () {
  "use strict";

  const BRANCHES = window.ApuyaImsCatalog.branches.map(([, label]) => label);
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const ICONS = {
    crown:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z"/></svg>',
    user:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/></svg>',
    clipboard:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h8l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v4h4"/><path d="M9 14h6M9 17h4"/></svg>',
  };

  const ROLE_META = {
    owner: { name: "Business Owner", sub: "Full strategic access \u2014 all branches", icon: "crown" },
    branch_manager: { name: "Branch Manager", sub: "Tactical access \u2014 own branch only", icon: "user" },
    inventory_checker: { name: "Inventory Checker", sub: "Operational access \u2014 data entry", icon: "clipboard" },
  };

  const FEATURE_LABEL = {
    kpi_dashboard: "KPI Dashboard",
    demand_forecast: "Demand Forecast",
    kmeans_clustering: "K-Means Clustering",
    decision_recs: "Decision Recommendations",
    tank_tracking: "Tank Asset Tracking",
    trip_accountability: "Trip Accountability",
    ims_sync: "IMS Sync Control",
    
    user_management: "User Management",
    reports: "Reports Generation",
  };

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function fail(err, what) {
    console.error("[APUYA] " + what + ":", err);
    const details = String((err && err.message) || "").toLowerCase();
    const isPermissionRlsError =
      what === "change the permission" &&
      ((err && err.code === "42501") || details.includes("row-level security"));

    if (isPermissionRlsError) {
      Portal.toast(
        "Supabase blocked this change. Check that your profile role is 'owner' and apply the role-permissions policy in Supabase.",
        6500
      );
      return;
    }

    Portal.toast("Couldn't " + what + ": " + (err && err.message ? err.message : "please try again"), 5200);
  }

  function initOwnerAccessHelp() {
    const wrapper = document.getElementById("ownerAccessHelp");
    const trigger = document.getElementById("ownerAccessHelpTrigger");
    const popover = document.getElementById("ownerAccessHelpPopover");
    if (!wrapper || !trigger || !popover) return;

    let hovered = false;

    const setOpen = (open) => {
      popover.hidden = !open;
    };

    const close = () => {
      hovered = false;
      setOpen(false);
    };

    wrapper.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "touch") return;
      hovered = true;
      setOpen(true);
    });

    wrapper.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "touch") return;
      hovered = false;
      if (!trigger.matches(":focus-visible")) setOpen(false);
    });

    wrapper.addEventListener("focusin", () => {
      if (trigger.matches(":focus-visible")) setOpen(true);
    });

    wrapper.addEventListener("focusout", (event) => {
      if (!wrapper.contains(event.relatedTarget) && !hovered) setOpen(false);
    });

    document.addEventListener("click", (event) => {
      if (!wrapper.contains(event.target)) close();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !popover.hidden) {
        close();
      }
    });
  }

  let perms = {}; // perms[role][feature] = true/false
  let users = [];
  let log = [];
  let permissionSaveInFlight = false;
  let customLogDateRange = null;

  const EXPAND_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" /></svg>';
  const EXIT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5" /></svg>';

  function logDateBounds(key, customRange, nowRef) {
    const active = String(key || "").trim();
    if (!active || active === "all") return null;
    if (active === "custom-applied" && customRange && customRange.start instanceof Date && customRange.end instanceof Date) {
      const start = new Date(customRange.start.getFullYear(), customRange.start.getMonth(), customRange.start.getDate(), 0, 0, 0, 0).getTime();
      const end = new Date(customRange.end.getFullYear(), customRange.end.getMonth(), customRange.end.getDate(), 23, 59, 59, 999).getTime();
      return { start, end };
    }
    const now = nowRef instanceof Date && Number.isFinite(nowRef.getTime()) ? nowRef : new Date();
    const startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
    if (active === "today") return { start: startDate.getTime(), end };
    if (active === "week") {
      const day = (startDate.getDay() + 6) % 7;
      startDate.setDate(startDate.getDate() - day);
      return { start: startDate.getTime(), end };
    }
    if (active === "7d") {
      startDate.setDate(startDate.getDate() - 6);
      return { start: startDate.getTime(), end };
    }
    if (active === "30d") {
      startDate.setDate(startDate.getDate() - 29);
      return { start: startDate.getTime(), end };
    }
    if (active === "month") {
      startDate.setDate(1);
      return { start: startDate.getTime(), end };
    }
    return null;
  }

  function bindSecurityFullscreenToggle(config) {
    const target = config && config.target;
    const button = config && config.button;
    if (!target || !button) return { handleClick: async () => {}, destroy: () => {} };

    const openLabel = config.openLabel || "Open in full screen";
    const exitLabel = config.exitLabel || "Exit full screen";
    const bodyClass = config.bodyClass || "sec-fullscreen-open";
    button.removeAttribute("title");

    const isFullscreen = () => document.fullscreenElement === target || target.classList.contains("is-fullscreen");

    const sync = () => {
      const active = isFullscreen();
      button.innerHTML = active ? EXIT_ICON : EXPAND_ICON;
      button.setAttribute("aria-label", active ? exitLabel : openLabel);
      button.setAttribute("aria-pressed", String(active));
      button.dataset.tooltip = active ? "Exit full screen" : "View full screen";
      button.removeAttribute("title");
      const anyFallback = Boolean(document.querySelector(".sec-fullscreen-section.is-fullscreen"));
      document.body.classList.toggle(bodyClass, anyFallback);
    };

    const enterFallback = () => {
      target.classList.add("is-fullscreen");
      sync();
    };

    const exitFallback = () => {
      target.classList.remove("is-fullscreen");
      sync();
    };

    const handleClick = async () => {
      if (document.fullscreenElement === target) {
        try {
          if (document.exitFullscreen) await document.exitFullscreen();
        } catch (err) {
          /* ignore */
        }
        exitFallback();
        return;
      }
      if (target.classList.contains("is-fullscreen")) {
        exitFallback();
        return;
      }
      if (typeof target.requestFullscreen === "function") {
        let timer = null;
        try {
          await Promise.race([
            target.requestFullscreen(),
            new Promise((_, reject) => {
              timer = window.setTimeout(() => reject(new Error("Fullscreen request timed out")), 250);
            }),
          ]);
          if (document.fullscreenElement !== target) enterFallback();
          else sync();
        } catch (err) {
          enterFallback();
        } finally {
          if (timer !== null) window.clearTimeout(timer);
        }
      } else {
        enterFallback();
      }
    };

    const onKeyDown = (event) => {
      if (event && event.key === "Escape" && target.classList.contains("is-fullscreen")) {
        exitFallback();
      }
    };

    button.addEventListener("click", handleClick);
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("keydown", onKeyDown);
    sync();

    return {
      handleClick,
      sync,
      destroy: () => {
        button.removeEventListener("click", handleClick);
        document.removeEventListener("fullscreenchange", sync);
        document.removeEventListener("keydown", onKeyDown);
        if (target.classList.contains("is-fullscreen")) exitFallback();
      },
    };
  }

  function setPermissionControlsPending(pending) {
    document.querySelectorAll("#roleGrid .switch").forEach((sw) => {
      sw.disabled = pending || sw.dataset.permissionMutable !== "true";
    });
  }

  function selfId() {
    return window.Data && Data.user ? Data.user.id : "u-owner";
  }

  /* ---------------- role cards ---------------- */
  function renderRoles() {
    const grid = document.getElementById("roleGrid");
    grid.replaceChildren();

    Data.ROLES.filter((role) => role !== "owner").forEach((role) => {
      const meta = ROLE_META[role];
      const card = el("section", "role-card");
      card.setAttribute("aria-label", meta.name + " permissions");

      const head = el("div", "role-head");
      const icon = el("span", "role-icon");
      icon.innerHTML = ICONS[meta.icon];
      const titles = el("div");
      titles.append(el("div", "role-name", meta.name), el("div", "role-sub", meta.sub));
      head.append(icon, titles);
      card.appendChild(head);

      Data.FEATURES.forEach((feature) => {
        // The owner always keeps everything; User Management is owner-only.
        const locked = role === "owner" || feature === "user_management";
        const on = role === "owner"
          ? true
          : feature === "user_management"
            ? false
            : Boolean(perms[role] && perms[role][feature]);

        const row = el("div", "perm-row" + (locked ? " is-locked" : ""));
        const label = el("span", "perm-label", FEATURE_LABEL[feature]);
        label.id = "pl-" + role + "-" + feature;

        const sw = el("button", "switch");
        sw.type = "button";
        sw.setAttribute("role", "switch");
        sw.setAttribute("aria-checked", on ? "true" : "false");
        sw.setAttribute("aria-labelledby", label.id);
        sw.dataset.permissionMutable = locked ? "false" : "true";
        if (locked) {
          sw.disabled = true;
          sw.title = role === "owner"
            ? "The owner always has full access."
            : "User Management is owner-only.";
        } else {
          sw.addEventListener("click", () => toggle(role, feature, sw));
        }
        row.append(label, sw);
        card.appendChild(row);
      });

      grid.appendChild(card);
    });
    grid.classList.remove("is-loading");
    grid.setAttribute("aria-busy", "false");
    if (window.Portal && typeof window.Portal.reveal === "function") window.Portal.reveal(grid);
    setPermissionControlsPending(permissionSaveInFlight);
  }

  async function toggle(role, feature, sw) {
    if (permissionSaveInFlight) return;

    const next = sw.getAttribute("aria-checked") !== "true";
    permissionSaveInFlight = true;
    setPermissionControlsPending(true);
    sw.setAttribute("aria-checked", next ? "true" : "false");
    sw.classList.add("is-busy");
    try {
      await Data.permissions.set(role, feature, next);
      perms[role] = perms[role] || {};
      perms[role][feature] = next;
      Data.log("Changed permission \u2014 " + ROLE_META[role].name + ": " + FEATURE_LABEL[feature] + " " + (next ? "ON" : "OFF"));
      Portal.toast(ROLE_META[role].name + ": " + FEATURE_LABEL[feature] + " is now " + (next ? "on" : "off") + ".");
      refreshLog();
    } catch (err) {
      sw.setAttribute("aria-checked", next ? "false" : "true");
      fail(err, "change the permission");
    } finally {
      sw.classList.remove("is-busy");
      permissionSaveInFlight = false;
      setPermissionControlsPending(false);
    }
  }

  async function refreshPerms() {
    const grid = document.getElementById("roleGrid");
    const retrying = Boolean(grid.querySelector(".role-load-error"));
    if (retrying) {
      const status = el("span", "apuya-loading-message", "Retrying role permissions…");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      const spinner = el("span", "apuya-loading-spinner");
      spinner.setAttribute("aria-hidden", "true");
      status.prepend(spinner);
      grid.replaceChildren(status);
      grid.setAttribute("aria-busy", "true");
    }

    try {
      const rows = await Data.permissions.list();
      perms = {};
      rows.forEach((r) => {
        perms[r.role] = perms[r.role] || {};
        perms[r.role][r.feature] = r.allowed;
      });
      renderRoles();
    } catch (err) {
      const showInlineError = grid.classList.contains("is-loading") || retrying;
      if (showInlineError) {
        const message = el("div", "role-load-error", "Couldn't load the role permissions.");
        const retry = el("button", "apuya-table-retry", "Retry");
        retry.type = "button";
        retry.addEventListener("click", refreshPerms);
        message.appendChild(retry);
        grid.replaceChildren(message);
        grid.classList.remove("is-loading");
        grid.setAttribute("aria-busy", "false");
      } else {
        fail(err, "load the permissions");
      }
    }
  }

  /* ---------------- accounts ---------------- */
  function renderUsers() {
    const body = document.getElementById("userBody");
    Portal.finishTableLoad(body);
    body.replaceChildren();
    const me = selfId();

    users.forEach((u) => {
      const tr = el("tr");
      tr.setAttribute("data-filter-item", "");

      const nameCell = el("td", "strong", u.name);
      if (u.id === me) nameCell.appendChild(el("span", "you-tag", "You"));
      if (u.isSuspended) nameCell.appendChild(el("span", "badge badge-red account-state", "Suspended"));

      const roleCell = el("td");
      if (u.id === me || u.role === "owner") {
        roleCell.appendChild(el("span", "badge badge-teal", ROLE_META[u.role] ? ROLE_META[u.role].name : u.role));
      } else {
        const sel = el("select", "role-select");
        sel.setAttribute("aria-label", "Role for " + u.name);
        Data.ROLES.filter((r) => r !== "owner").forEach((r) => sel.appendChild(new Option(ROLE_META[r].name, r)));
        sel.value = u.role;
        sel.addEventListener("change", () => changeRole(u, sel));
        roleCell.appendChild(sel);
      }

      const actions = el("div", "row-btns");
      if (u.id !== me && u.role !== "owner") {
        const suspend = el("button", "icon-mini " + (u.isSuspended ? "restore-access" : "suspend-access"));
        suspend.type = "button";
        suspend.title = u.isSuspended ? "Restore access for " + u.name : "Suspend " + u.name;
        suspend.setAttribute("aria-label", suspend.title);
        suspend.innerHTML = u.isSuspended
          ? '<svg class="icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.64-6.36L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>'
          : '<svg class="icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="m9 15 6 3"/></svg>';
        suspend.addEventListener("click", () => setUserSuspended(u));
        actions.appendChild(suspend);

        const del = el("button", "icon-mini danger");
        del.type = "button";
        del.title = "Remove " + u.name;
        del.setAttribute("aria-label", "Remove " + u.name);
        del.innerHTML = '<svg class="icon" width="15" height="15" aria-hidden="true"><use href="#icon-trash"></use></svg>';
        del.addEventListener("click", () => removeUser(u));
        actions.appendChild(del);
      } else {
        actions.appendChild(el("span", "muted", "\u2014"));
      }
      const actionCell = el("td", "ta-center");
      actionCell.appendChild(actions);

      tr.append(nameCell, el("td", null, u.email || "--"), roleCell, el("td", null, u.branch || "All branches"), actionCell);
      body.appendChild(tr);
    });

    if (users.length === 0) {
      const tr = el("tr");
      const c = el("td", "muted ta-center", "No accounts yet.");
      c.colSpan = 5;
      tr.appendChild(c);
      body.appendChild(tr);
    }
  }

  async function refreshUsers() {
    const body = document.getElementById("userBody");
    const loading = Portal.beginTableLoad(body, 5, "Loading staff accounts");
    try {
      const rows = await Data.users.list();
      if (!loading.isCurrent()) return;
      users = rows;
      loading.finish();
      renderUsers();
    } catch (err) {
      if (loading.fail("Could not load staff accounts.", () => { void refreshUsers(); })) {
        console.warn("[APUYA] Could not load staff accounts:", err);
      }
    }
  }

  async function changeRole(u, sel) {
    const before = u.role;
    const next = sel.value;
    try {
      await Data.users.setRole(u.id, next);
      u.role = next;
      Data.log("Changed role of " + u.name + " from " + ROLE_META[before].name + " to " + ROLE_META[next].name);
      Portal.toast(u.name + " is now " + ROLE_META[next].name + ".");
      refreshLog();
    } catch (err) {
      sel.value = before;
      fail(err, "change the role");
    }
  }

  async function removeUser(u) {
    const yes = await Portal.confirm({
      title: "Remove " + u.name + "?",
      body: "They will no longer be able to sign in. This cannot be undone.",
      detail: u.email + " \u00B7 " + (ROLE_META[u.role] ? ROLE_META[u.role].name : u.role),
      confirmText: "Remove",
    });
    if (!yes) return;
    try {
      await Data.users.remove(u.id);
      users = users.filter((x) => x.id !== u.id);
      renderUsers();
      Data.log("Removed user: " + u.name + " (" + (ROLE_META[u.role] ? ROLE_META[u.role].name : u.role) + ")");
      Portal.toast(u.name + " removed.");
      refreshLog();
    } catch (err) {
      fail(err, "remove the account");
    }
  }

  async function setUserSuspended(u) {
    const suspend = !u.isSuspended;
    const yes = await Portal.confirm({
      title: suspend ? "Suspend " + u.name + "?" : "Restore access for " + u.name + "?",
      body: suspend
        ? "This account will be blocked from signing in and accessing protected system data. You can restore access later."
        : "This account will be allowed to sign in and access the system again.",
      detail: u.email + " \u00B7 " + (ROLE_META[u.role] ? ROLE_META[u.role].name : u.role),
      confirmText: suspend ? "Suspend Account" : "Restore Access",
    });
    if (!yes) return;
    try {
      await Data.users.setSuspended(u.id, suspend);
      u.isSuspended = suspend;
      renderUsers();
      Data.log((suspend ? "Suspended account: " : "Restored account access: ") + u.name + " (" + (ROLE_META[u.role] ? ROLE_META[u.role].name : u.role) + ")");
      Portal.toast(suspend ? u.name + " is suspended." : u.name + " can sign in again.");
      refreshLog();
    } catch (err) {
      fail(err, suspend ? "suspend the account" : "restore account access");
    }
  }

  function addUser() {
    Forms.open({
      title: "Add User",
      note: "For a new account, set a temporary password. For an Auth account you added manually, leave it blank; this adds the missing app profile and keeps its current password.",
      fields: [
        { key: "name", label: "Full name", type: "text", placeholder: "e.g. M. Dela Cruz", maxlength: 60 },
        { key: "email", label: "Email", type: "email", placeholder: "name@example.com", maxlength: 120 },
        { key: "role", label: "Role", type: "select", options: Data.ROLES.filter((r) => r !== "owner").map((r) => ({ value: r, label: ROLE_META[r].name })) },
        { key: "branch", label: "Branch (optional)", type: "text", list: BRANCHES, placeholder: "e.g. Daet", maxlength: 40, required: false },
        { key: "password", label: "Temporary password (new account only)", type: "password", placeholder: "Leave blank for an existing Auth account", maxlength: 72, required: false },
      ],
      values: { name: "", email: "", role: "inventory_checker", branch: "", password: "" },
      confirmText: "Create Account",
      validate: (v) => {
        v.email = v.email.toLowerCase();
        if (v.name.length < 2) return "Please enter the person's full name.";
        if (!EMAIL_PATTERN.test(v.email)) return "Please enter a valid email address.";
        if (v.password && v.password.length < 8) return "Password must be at least 8 characters.";
        if (users.some((u) => (u.email || "").toLowerCase() === v.email)) return "An account with that email already exists.";
        return "";
      },
      onSave: async (v) => {
        try {
          await Data.users.create({ name: v.name, email: v.email, role: v.role, branch: v.branch || "", password: v.password });
          await refreshUsers();
          Data.log("Added new user: " + v.name + " (" + ROLE_META[v.role].name + (v.branch ? " \u2014 " + v.branch : "") + ")");
          Portal.toast(v.name + " can now sign in.");
          refreshLog();
        } catch (err) {
          fail(err, "create the account");
        }
      },
    });
  }

  /* ---------------- activity log ---------------- */
  function fmtTime(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, "0");
    const hms = p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return hms;
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " " + hms;
  }

  function actionCell(entry) {
    const c = el("td");
    const m = /^(\S+)(\s[\s\S]*)?$/.exec(entry.action);
    if (m && (entry.result === "approved" || entry.result === "failed")) {
      c.appendChild(el("span", entry.result === "failed" ? "log-failed" : "log-ok", m[1]));
      c.appendChild(document.createTextNode(m[2] || ""));
    } else {
      c.textContent = entry.action;
    }
    return c;
  }

  function logCategory(entry) {
    const text = String(entry.action || "").toLowerCase();
    if (/sign(?:ed)?\s*(?:in|out)|login|log out|password|suspend/.test(text)) return "auth";
    if (/permission|role|user|account|access/.test(text)) return "access";
    if (/inventory|stock|tank|batch/.test(text)) return "inventory";
    if (/trip|deliver|rider|empt(?:y|ies)/.test(text)) return "delivery";
    if (/ims|sync|validat|transaction|discrepanc/.test(text)) return "ims";
    if (/report|export|generat/.test(text)) return "reports";
    return "other";
  }

  function applyLogFilters() {
    const query = (document.getElementById("logSearch")?.value || "").trim().toLowerCase();
    const pageQuery = (document.getElementById("pageSearch")?.value || "").trim().toLowerCase();
    const category = document.getElementById("logCategoryFilter")?.value || "all";
    const result = document.getElementById("logResultFilter")?.value || "all";
    const logRange = document.getElementById("logDateFilter")?.value || "all";
    const topRange = document.getElementById("dateRange")?.value || "";
    const activeRange = logRange !== "all" ? logRange : (topRange && topRange !== "custom" ? topRange : "all");
    const bounds = logDateBounds(activeRange, customLogDateRange);

    const rows = Array.from(document.querySelectorAll("#logBody tr[data-log-entry]"));
    let visible = 0;
    rows.forEach((row) => {
      const ts = Number(row.dataset.timestamp);
      const matches =
        (!query || row.dataset.searchText.includes(query)) &&
        (!pageQuery || row.dataset.searchText.includes(pageQuery)) &&
        (category === "all" || row.dataset.category === category) &&
        (result === "all" || row.dataset.result === result) &&
        (!bounds || (ts >= bounds.start && ts <= bounds.end));
      row.hidden = !matches;
      if (matches) visible += 1;
    });

    const empty = document.getElementById("logEmpty");
    if (empty) {
      empty.textContent = log.length ? "No activity logs match these filters." : "No activity recorded yet.";
      empty.hidden = !log.length || visible > 0;
    }
    const countEl = document.getElementById("logFilterCount");
    if (countEl) {
      countEl.textContent =
        "Showing " + visible + " of " + log.length + " loaded entries (latest 100)";
    }
  }

  function renderLog() {
    const body = document.getElementById("logBody");
    Portal.finishTableLoad(body);
    body.replaceChildren();
    log.forEach((e) => {
      const tr = el("tr");
      tr.dataset.logEntry = "true";
      tr.dataset.category = logCategory(e);
      tr.dataset.result = e.result || "ok";
      tr.dataset.timestamp = String(e.at || 0);
      tr.dataset.searchText = [e.user, e.action, e.ip, fmtTime(e.at)].join(" ").toLowerCase();
      tr.append(el("td", "log-time", fmtTime(e.at)), el("td", null, e.user), actionCell(e), el("td", null, e.ip || "--"));
      body.appendChild(tr);
    });
    if (log.length === 0) {
      const tr = el("tr");
      const c = el("td", "muted ta-center", "No activity recorded yet.");
      c.colSpan = 4;
      tr.appendChild(c);
      body.appendChild(tr);
    }
    applyLogFilters();
  }

  async function refreshLog() {
    const body = document.getElementById("logBody");
    const loading = Portal.beginTableLoad(body, 4, "Loading activity log");
    try {
      const rows = await Data.activity.list(100);
      if (!loading.isCurrent()) return;
      log = rows;
      loading.finish();
      renderLog();
    } catch (err) {
      if (loading.fail("Could not load the activity log.", () => { void refreshLog(); })) {
        console.warn("[APUYA] Could not load the activity log:", err);
      }
    }
  }

  /* ---------------- boot ---------------- */
  document.addEventListener("DOMContentLoaded", async () => {
    initOwnerAccessHelp();
    document.getElementById("addUserBtn").addEventListener("click", addUser);
    ["logSearch", "logCategoryFilter", "logResultFilter", "logDateFilter"].forEach((id) => {
      const control = document.getElementById(id);
      if (control) control.addEventListener(control.tagName === "INPUT" ? "input" : "change", applyLogFilters);
    });

    const pageSearchEl = document.getElementById("pageSearch");
    if (pageSearchEl) pageSearchEl.addEventListener("input", applyLogFilters);

    const dateRangeEl = document.getElementById("dateRange");
    const logDateFilterEl = document.getElementById("logDateFilter");
    const onTopDateChange = () => {
      if (!dateRangeEl || dateRangeEl.value === "custom") return;
      if (dateRangeEl.value !== "custom-applied") customLogDateRange = null;
      if (logDateFilterEl) {
        logDateFilterEl.value = ["today", "7d", "30d"].includes(dateRangeEl.value) ? dateRangeEl.value : "all";
      }
      applyLogFilters();
    };
    if (dateRangeEl) dateRangeEl.addEventListener("change", onTopDateChange);

    const onCustomDateRange = (event) => {
      const detail = event.detail || {};
      if (!(detail.start instanceof Date) || !(detail.end instanceof Date)) return;
      customLogDateRange = { start: detail.start, end: detail.end };
      if (logDateFilterEl) logDateFilterEl.value = "all";
      applyLogFilters();
    };
    document.addEventListener("daterange:change", onCustomDateRange);

    document.getElementById("logFilterReset").addEventListener("click", () => {
      document.getElementById("logSearch").value = "";
      document.getElementById("logCategoryFilter").value = "all";
      document.getElementById("logResultFilter").value = "all";
      document.getElementById("logDateFilter").value = "all";
      customLogDateRange = null;
      if (dateRangeEl && dateRangeEl.value) dateRangeEl.value = "";
      applyLogFilters();
    });

    const fullscreenHandles = [
      bindSecurityFullscreenToggle({
        target: document.getElementById("usersSection"),
        button: document.getElementById("usersFullscreenBtn"),
        openLabel: "Open staff accounts in full screen",
        exitLabel: "Exit staff accounts full screen",
      }),
      bindSecurityFullscreenToggle({
        target: document.getElementById("logSection"),
        button: document.getElementById("logFullscreenBtn"),
        openLabel: "Open activity log in full screen",
        exitLabel: "Exit activity log full screen",
      }),
    ];

    await Data.ready; // signed-in + role check (redirects people without User Management)
    const refreshAll = () => Promise.all([refreshPerms(), refreshUsers(), refreshLog()]);
    await refreshAll();

    const onImsRefresh = () => { void refreshAll(); };
    const onVisibilityChange = () => { if (!document.hidden) void refreshAll(); };
    window.addEventListener("apuya:ims-refresh", onImsRefresh);
    document.addEventListener("visibilitychange", onVisibilityChange);

    const unsubscribes = [];
    const registerUnsub = (fn) => { if (typeof fn === "function") unsubscribes.push(fn); };
    registerUnsub(Data.permissions.subscribe(refreshPerms));
    registerUnsub(Data.users.subscribe(refreshUsers));
    registerUnsub(Data.activity.subscribe(refreshLog));

    window.addEventListener("pagehide", () => {
      unsubscribes.forEach((unsub) => {
        try { unsub(); } catch (err) { /* ignore */ }
      });
      fullscreenHandles.forEach((handle) => handle.destroy());
      if (pageSearchEl) pageSearchEl.removeEventListener("input", applyLogFilters);
      if (dateRangeEl) dateRangeEl.removeEventListener("change", onTopDateChange);
      document.removeEventListener("daterange:change", onCustomDateRange);
      window.removeEventListener("apuya:ims-refresh", onImsRefresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }, { once: true });
  });

  window.ApuyaSecurity = {
    logCategory,
    logDateBounds,
    bindSecurityFullscreenToggle,
  };
})();
