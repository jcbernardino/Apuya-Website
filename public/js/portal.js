// APUYA: DSS - shared behavior for every signed-in owner page.
// (Data-holder mode: pages show sample data until the IMS integration is live.)

(function setupGlobalErrorHandling() {
  window.addEventListener("error", (event) => {
    if (event.error) console.error("[APUYA] Unhandled error:", event.error);
  });
  window.addEventListener("unhandledrejection", (event) => {
    console.error("[APUYA] Unhandled rejection:", event.reason);
  });
})();

/* ------------------------------------------------------------------
   Public helpers: Portal.toast(message) and Portal.confirm({...})
   ------------------------------------------------------------------ */
window.Portal = (function () {
  const ICON_CHECK =
    '<svg class="icon" width="18" height="18" aria-hidden="true"><use href="#icon-check"></use></svg>';

  let toastHost = null;

  function getToastHost() {
    if (!toastHost) {
      toastHost = document.createElement("div");
      toastHost.className = "toast-host";
      toastHost.setAttribute("role", "status");
      toastHost.setAttribute("aria-live", "polite");
      document.body.appendChild(toastHost);
    }
    return toastHost;
  }

  function toast(message, ms) {
    const el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = ICON_CHECK + "<span></span>";
    el.querySelector("span").textContent = message;
    getToastHost().appendChild(el);

    window.setTimeout(() => {
      el.classList.add("is-leaving");
      window.setTimeout(() => el.remove(), 300);
    }, ms || 3200);
  }

  // Resolves true when the user confirms, false when they cancel / press Esc.
  function confirmDialog(options) {
    const opts = Object.assign(
      { title: "Are you sure?", body: "", detail: "", confirmText: "Confirm", cancelText: "Cancel" },
      options
    );

    return new Promise((resolve) => {
      const previouslyFocused = document.activeElement;

      const backdrop = document.createElement("div");
      backdrop.className = "modal-backdrop";

      const modal = document.createElement("div");
      modal.className = "modal";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      modal.setAttribute("aria-labelledby", "modalTitle");

      const title = document.createElement("h2");
      title.id = "modalTitle";
      title.textContent = opts.title;
      modal.appendChild(title);

      if (opts.body) {
        const p = document.createElement("p");
        p.textContent = opts.body;
        modal.appendChild(p);
      }

      if (opts.detail) {
        const d = document.createElement("div");
        d.className = "modal-detail";
        d.textContent = opts.detail;
        modal.appendChild(d);
      }

      const actions = document.createElement("div");
      actions.className = "modal-actions";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn-ghost";
      cancelBtn.textContent = opts.cancelText;

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "btn";
      okBtn.textContent = opts.confirmText;

      actions.append(cancelBtn, okBtn);
      modal.appendChild(actions);
      backdrop.appendChild(modal);
      document.body.appendChild(backdrop);
      okBtn.focus();

      function close(result) {
        document.removeEventListener("keydown", onKey, true);
        backdrop.remove();
        if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus();
        resolve(result);
      }

      function onKey(e) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close(false);
        } else if (e.key === "Tab") {
          // Keep keyboard focus inside the dialog.
          const focusables = [cancelBtn, okBtn];
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }

      document.addEventListener("keydown", onKey, true);
      cancelBtn.addEventListener("click", () => close(false));
      okBtn.addEventListener("click", () => close(true));
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) close(false);
      });
    });
  }

  return { toast: toast, confirm: confirmDialog };
})();

/* ------------------------------------------------------------------
   Page shell behavior
   ------------------------------------------------------------------ */
document.addEventListener("DOMContentLoaded", () => {
  const sidebar = document.getElementById("sidebar");
  const toggle = document.getElementById("sidebarToggle");
  const menuBtn = document.getElementById("menuBtn");
  const backdrop = document.getElementById("backdrop");

  function setSidebar(open) {
    if (!sidebar) return;
    sidebar.classList.toggle("is-open", open);
    if (backdrop) backdrop.classList.toggle("is-visible", open);
    [toggle, menuBtn].forEach((btn) => btn && btn.setAttribute("aria-expanded", String(open)));
  }

  function toggleSidebar() {
    setSidebar(!sidebar.classList.contains("is-open"));
  }

  if (toggle) toggle.addEventListener("click", toggleSidebar);
  if (menuBtn) menuBtn.addEventListener("click", toggleSidebar);
  if (backdrop) backdrop.addEventListener("click", () => setSidebar(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && sidebar && sidebar.classList.contains("is-open")) setSidebar(false);
  });

  // Modules that are not built yet: tell the user instead of a dead link.
  document.querySelectorAll("[data-soon]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      Portal.toast(el.getAttribute("data-soon") + " is coming soon.");
      if (sidebar && sidebar.classList.contains("is-open")) setSidebar(false);
    });
  });

  // Log out: ask first, then return to the sign-in page.
  const logoutBtn = document.getElementById("logoutBtn");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", () => {
      if (document.getElementById("logoutConfirm")) return;

      const overlay = document.createElement("div");
      overlay.className = "confirm-overlay";
      overlay.id = "logoutConfirm";
      overlay.innerHTML =
        '<div class="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle" aria-describedby="confirmText">' +
        '<div class="confirm-title" id="confirmTitle">Log out</div>' +
        '<p class="confirm-text" id="confirmText">Do you want to log out?</p>' +
        '<div class="confirm-actions">' +
        '<button type="button" class="confirm-btn confirm-cancel" id="confirmCancel">Cancel</button>' +
        '<button type="button" class="confirm-btn confirm-proceed" id="confirmProceed">Proceed</button>' +
        "</div></div>";
      document.body.appendChild(overlay);

      const cancelBtn = overlay.querySelector("#confirmCancel");
      const proceedBtn = overlay.querySelector("#confirmProceed");
      let busy = false;

      function close() {
        if (busy) return;
        document.removeEventListener("keydown", onKey);
        overlay.remove();
        logoutBtn.focus();
      }

      function onKey(e) {
        if (e.key === "Escape") close();
      }

      cancelBtn.addEventListener("click", close);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) close();
      });
      document.addEventListener("keydown", onKey);

      proceedBtn.addEventListener("click", async () => {
        busy = true;
        proceedBtn.disabled = true;
        cancelBtn.disabled = true;
        proceedBtn.textContent = "Logging out...";
        try {
          if (window.Data) {
            await Data.log("Signed out");
            await Data.auth.signOut();
          }
        } catch (err) {
          console.error("[APUYA] sign out failed:", err);
        }
        window.location.href = "index.html";
      });

      cancelBtn.focus();
    });
  }
  // Refresh: spin feedback (no live data source yet).
  const refreshBtn = document.getElementById("refreshBtn");
  if (refreshBtn) {
    const icon = refreshBtn.querySelector("svg");
    refreshBtn.addEventListener("click", () => {
      if (icon) {
        icon.classList.remove("spin");
        icon.getBoundingClientRect(); // restart the animation on repeat clicks
        icon.classList.add("spin");
      }
      Portal.toast("Data refreshed. Sample data is shown until IMS is connected.");
    });
  }

  // Copy link to the current page.
  const linkBtn = document.getElementById("linkBtn");
  if (linkBtn) {
    linkBtn.addEventListener("click", async () => {
      const url = window.location.href.split("#")[0];
      try {
        await navigator.clipboard.writeText(url);
        Portal.toast("Link copied to clipboard.");
      } catch (err) {
        // Clipboard API needs https/localhost; fall back to a temporary input.
        const tmp = document.createElement("input");
        tmp.value = url;
        document.body.appendChild(tmp);
        tmp.select();
        try {
          document.execCommand("copy");
          Portal.toast("Link copied to clipboard.");
        } catch (e2) {
          Portal.toast("Couldn't copy the link. Copy it from the address bar instead.");
        }
        tmp.remove();
      }
    });
  }

  // Bell: jump to the alerts section on the Dashboard.
  const bellBtn = document.getElementById("bellBtn");
  if (bellBtn) {
    bellBtn.addEventListener("click", () => {
      const target = document.getElementById("alerts");
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      } else {
        window.location.href = "dashboard.html#alerts";
      }
    });
  }

   // Date range: presets + a Custom Range calendar (sample data until IMS is connected).
  const dateRange = document.getElementById("dateRange");
  if (dateRange) {
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const WEEKDAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
    const DASH = " \u2013 ";

    // "Custom Range" is added to the list here, so every page gets it automatically.
    const customOpt = new Option("Custom Range", "custom");
    dateRange.appendChild(customOpt);
    let appliedOpt = null; // the entry that shows the chosen dates, e.g. "Nov 1 - 7, 2026"
    let applied = null;    // { start: Date, end: Date }
    let lastValue = dateRange.value;

    const sync = () => dateRange.classList.toggle("is-placeholder", dateRange.value === "");
    sync();

    const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const fullDate = (d) => MONTHS[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear();

    function rangeText(s, e, long) {
      const names = long ? MONTHS : MONTHS_SHORT;
      if (s.getFullYear() !== e.getFullYear()) {
        return names[s.getMonth()] + " " + s.getDate() + ", " + s.getFullYear() + DASH + names[e.getMonth()] + " " + e.getDate() + ", " + e.getFullYear();
      }
      if (s.getMonth() !== e.getMonth()) {
        return names[s.getMonth()] + " " + s.getDate() + DASH + names[e.getMonth()] + " " + e.getDate() + ", " + e.getFullYear();
      }
      if (s.getDate() === e.getDate()) return names[s.getMonth()] + " " + s.getDate() + ", " + s.getFullYear();
      return names[s.getMonth()] + " " + s.getDate() + DASH + e.getDate() + ", " + e.getFullYear();
    }

    function openPicker() {
      if (document.getElementById("rangePicker")) return;

      const today = midnight(new Date());
      let start = applied ? applied.start : null;
      let end = applied ? applied.end : null;
      let hover = null;
      let view = new Date((start || today).getFullYear(), (start || today).getMonth(), 1);
      const cells = []; // { el, date }

      const overlay = document.createElement("div");
      overlay.className = "range-overlay";
      overlay.id = "rangePicker";
      overlay.innerHTML =
        '<div class="range-card" role="dialog" aria-modal="true" aria-label="Choose a custom date range">' +
        '<div class="range-main">' +
        '<div class="range-cal">' +
        '<div class="range-head">' +
        '<button type="button" class="range-nav" data-nav="-1" aria-label="Previous month">&#8249;</button>' +
        '<div class="range-month" aria-live="polite"></div>' +
        '<button type="button" class="range-nav" data-nav="1" aria-label="Next month">&#8250;</button>' +
        "</div>" +
        '<div class="range-week">' + WEEKDAYS.map((w) => "<span>" + w + "</span>").join("") + "</div>" +
        '<div class="range-grid"></div>' +
        "</div>" +
        '<div class="range-side">' +
        '<div class="range-field"><span class="range-label">START DATE</span><div class="range-box" data-box="start"></div></div>' +
        '<div class="range-field"><span class="range-label">END DATE</span><div class="range-box" data-box="end"></div></div>' +
        "</div>" +
        "</div>" +
        '<div class="range-foot">' +
        '<div class="range-summary"><span class="range-label">RANGE:</span> <span data-summary></span></div>' +
        '<div class="range-actions">' +
        '<button type="button" class="range-btn range-cancel">Cancel</button>' +
        '<button type="button" class="range-btn range-done">Done</button>' +
        "</div></div></div>";
      document.body.appendChild(overlay);

      const card = overlay.querySelector(".range-card");
      const monthEl = overlay.querySelector(".range-month");
      const grid = overlay.querySelector(".range-grid");
      const startBox = overlay.querySelector('[data-box="start"]');
      const endBox = overlay.querySelector('[data-box="end"]');
      const summaryEl = overlay.querySelector("[data-summary]");
      const doneBtn = overlay.querySelector(".range-done");

      function place() {
        const r = dateRange.getBoundingClientRect();
        if (window.innerWidth < 720) {
          card.style.left = "12px";
          card.style.right = "12px";
          card.style.width = "auto";
        } else {
          card.style.left = "auto";
          card.style.width = "";
          card.style.right = Math.max(12, window.innerWidth - r.right) + "px";
        }
        card.style.top = Math.max(12, Math.min(r.bottom + 8, window.innerHeight - card.offsetHeight - 12)) + "px";
      }

      // Which dates are shaded right now (also previews the range while choosing the end date).
      function shaded() {
        if (start && end) return [start, end];
        if (start && hover) return start <= hover ? [start, hover] : [hover, start];
        return start ? [start, start] : [null, null];
      }

      function paint() {
        const [lo, hi] = shaded();
        cells.forEach(({ el, date }) => {
          const t = date.getTime();
          const isLo = lo && t === lo.getTime();
          const isHi = hi && t === hi.getTime();
          el.classList.toggle("is-edge", Boolean(isLo || isHi));
          el.classList.toggle("is-lo", Boolean(isLo && hi && hi > lo));
          el.classList.toggle("is-hi", Boolean(isHi && lo && hi > lo));
          el.classList.toggle("is-between", Boolean(lo && hi && date > lo && date < hi));
        });

        startBox.textContent = start ? fullDate(start) : "Select a date";
        endBox.textContent = end ? fullDate(end) : start ? fullDate(start) : "Select a date";
        startBox.classList.toggle("is-empty", !start);
        endBox.classList.toggle("is-empty", !start);
        summaryEl.textContent = start ? rangeText(start, end || start, true) : "Pick a start date";
        doneBtn.disabled = !start;
      }

      function build() {
        monthEl.textContent = MONTHS[view.getMonth()] + " " + view.getFullYear();
        grid.innerHTML = "";
        cells.length = 0;
        const offset = (new Date(view.getFullYear(), view.getMonth(), 1).getDay() + 6) % 7; // Monday first

        for (let i = 0; i < 42; i += 1) {
          const date = new Date(view.getFullYear(), view.getMonth(), 1 - offset + i);
          const cell = document.createElement("div");
          cell.className = "range-cell";
          if (date.getMonth() !== view.getMonth()) cell.classList.add("is-out");
          if (date.getTime() === today.getTime()) cell.classList.add("is-today");

          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "range-day";
          btn.textContent = String(date.getDate());
          btn.setAttribute("aria-label", fullDate(date));

          btn.addEventListener("mouseenter", () => {
            if (start && !end) {
              hover = date;
              paint();
            }
          });
          btn.addEventListener("click", () => {
            if (!start || end) {
              start = date;
              end = null;
              hover = null;
            } else if (date < start) {
              end = start;
              start = date;
            } else {
              end = date;
            }
            if (date.getMonth() !== view.getMonth()) {
              view = new Date(date.getFullYear(), date.getMonth(), 1);
              build();
            }
            paint();
          });

          cell.appendChild(btn);
          grid.appendChild(cell);
          cells.push({ el: cell, date });
        }
        paint();
      }

      function close(keepValue) {
        document.removeEventListener("keydown", onKey);
        window.removeEventListener("resize", place);
        overlay.remove();
        if (!keepValue) {
          dateRange.value = lastValue; // Cancel: go back to what was selected before
          sync();
        }
        dateRange.focus();
      }

      function onKey(e) {
        if (e.key === "Escape") close(false);
      }

      overlay.querySelectorAll("[data-nav]").forEach((b) =>
        b.addEventListener("click", () => {
          view = new Date(view.getFullYear(), view.getMonth() + Number(b.getAttribute("data-nav")), 1);
          build();
        })
      );
      grid.addEventListener("mouseleave", () => {
        if (hover) {
          hover = null;
          paint();
        }
      });
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) close(false);
      });
      overlay.querySelector(".range-cancel").addEventListener("click", () => close(false));

      doneBtn.addEventListener("click", () => {
        if (!start) return;
        const finish = end || start;
        applied = { start, end: finish };

        // Replace the "Select Date Range" text with the chosen dates.
        if (appliedOpt) appliedOpt.remove();
        appliedOpt = new Option(rangeText(start, finish, false), "custom-applied");
        dateRange.insertBefore(appliedOpt, customOpt);
        dateRange.value = "custom-applied";
        lastValue = "custom-applied";
        sync();

        close(true);
        Portal.toast("Date range set to " + rangeText(start, finish, true) + ". Sample data is shown until IMS is connected.");
        document.dispatchEvent(new CustomEvent("daterange:change", { detail: { start, end: finish } }));
      });

      document.addEventListener("keydown", onKey);
      window.addEventListener("resize", place);
      build();
      place();
      doneBtn.disabled = !start;
    }

    dateRange.addEventListener("change", () => {
      if (dateRange.value === "custom") {
        openPicker();
        return;
      }
      sync();
      lastValue = dateRange.value;
      if (dateRange.value && dateRange.value !== "custom-applied") {
        Portal.toast(
          "Date range set to " + dateRange.options[dateRange.selectedIndex].text + ". Sample data is shown until IMS is connected."
        );
      }
    });
  }

  // Page search: hides any [data-filter-item] that doesn't match the text.
  const searchInput = document.getElementById("pageSearch");
  if (searchInput) {
    const applyFilter = () => {
      const q = searchInput.value.trim().toLowerCase();

      document.querySelectorAll("[data-filter-item]").forEach((el) => {
        el.hidden = q !== "" && !el.textContent.toLowerCase().includes(q);
      });

      document.querySelectorAll("[data-filter-group]").forEach((group) => {
        const items = Array.from(group.querySelectorAll("[data-filter-item]"));
        const anyVisible = items.some((el) => !el.hidden);
        const note = group.querySelector(".empty-note");
        if (note) note.hidden = anyVisible || q === "";
      });
    };

    searchInput.addEventListener("input", applyFilter);
    const searchBtn = document.querySelector(".search-btn");
    if (searchBtn) searchBtn.addEventListener("click", () => searchInput.focus());
  }
});


/* ------------------------------------------------------------------
   Live date & time in the top bar (uses the device clock)
   ------------------------------------------------------------------ */
document.addEventListener("DOMContentLoaded", () => {
  const m = document.getElementById("dateMonth");
  const d = document.getElementById("dateDay");
  const y = document.getElementById("dateYear");
  const t = document.getElementById("dateTime");
  if (!m || !d || !y) return;

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n) => String(n).padStart(2, "0");

  function tick() {
    const now = new Date();
    m.textContent = MONTHS[now.getMonth()];
    d.textContent = pad(now.getDate());
    y.textContent = now.getFullYear();
    if (t) {
      t.textContent = pad(now.getHours()) + ":" + pad(now.getMinutes()) + ":" + pad(now.getSeconds());
    }
  }

  tick();
  window.setInterval(tick, 1000);
});

/* ==========================================================
   APUYA: DSS - Fixed Notification Center
   Opens without scrolling or navigating away from the page.
   ========================================================== */

(() => {
  function initializeNotifications() {
    const bell = document.getElementById("bellBtn");

    if (!bell) return;

    // Prevent initialization twice on the same page.
    if (bell.dataset.notificationInitialized === "true") return;
    bell.dataset.notificationInitialized = "true";

    const STORAGE_KEY = "apuya.notifications.v2";

    const defaultNotifications = [
      {
        id: "stock-daet",
        title: "Low Stock — 11kg cylinders",
        message: "Daet branch stock is below the safety threshold.",
        level: "critical",
        time: "Just now",
        href: "inventory-tanks.html"
      },
      {
        id: "stock-basud",
        title: "Low Stock — 11kg cylinders",
        message: "Basud branch stock needs replenishment.",
        level: "warning",
        time: "5 minutes ago",
        href: "inventory-tanks.html"
      },
      {
        id: "stock-san-lorenzo",
        title: "Low Stock — San Lorenzo Ruiz",
        message: "Review the available cylinder inventory.",
        level: "warning",
        time: "18 minutes ago",
        href: "inventory-tanks.html"
      },
      {
        id: "demand-pambuhan",
        title: "Projected Demand Spike",
        message: "Review the demand forecast for Pambuhan.",
        level: "info",
        time: "Yesterday",
        href: "strategic-analytics.html"
      }
    ];

    function loadNotifications() {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);

        if (saved !== null) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch (error) {
        console.error("Could not load notifications:", error);
      }

      return defaultNotifications.map(item => ({
        ...item,
        read: false
      }));
    }

    let notifications = loadNotifications();

    // Build the panel directly under body, not inside the header.
    let panel = document.getElementById("notificationPanel");

    if (panel) panel.remove();

    panel = document.createElement("section");
    panel.id = "notificationPanel";
    panel.className = "notification-panel";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Notifications");

    panel.innerHTML = `
      <div class="notification-header">
        <strong>
          NOTIFICATIONS
          <span id="notificationCount" class="notification-count"></span>
        </strong>
        <button type="button" id="notificationClear"
                class="notification-clear">
          Clear All
        </button>
      </div>

      <div id="notificationList" class="notification-list"></div>

      <div id="notificationEmpty" class="notification-empty" hidden>
        <strong>You're all caught up!</strong>
        <span>No notifications to display.</span>
        <button type="button" id="notificationRestore">
          Restore Demo Notifications
        </button>
      </div>
    `;

    document.body.appendChild(panel);

    const countEl = panel.querySelector("#notificationCount");
    const listEl = panel.querySelector("#notificationList");
    const emptyEl = panel.querySelector("#notificationEmpty");
    const clearBtn = panel.querySelector("#notificationClear");
    const restoreBtn = panel.querySelector("#notificationRestore");

    function saveNotifications() {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(notifications)
        );
      } catch (error) {
        console.error("Could not save notifications:", error);
      }
    }

    function positionPanel() {
      const rect = bell.getBoundingClientRect();
      const panelWidth = Math.min(350, window.innerWidth - 24);

      panel.style.width = `${panelWidth}px`;

      // Fixed viewport coordinates: do not use page scroll offsets.
      let left = rect.right - panelWidth;

      left = Math.max(
        12,
        Math.min(left, window.innerWidth - panelWidth - 12)
      );

      let top = rect.bottom + 8;

      // Keep the panel inside the visible viewport.
      const panelHeight = Math.min(
        panel.scrollHeight || 420,
        window.innerHeight - 24
      );

      if (top + panelHeight > window.innerHeight - 12) {
        top = rect.top - panelHeight - 8;
      }

      top = Math.max(
        12,
        Math.min(top, window.innerHeight - panelHeight - 12)
      );

      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
    }

    function renderNotifications() {
      const unread = notifications.filter(item => !item.read).length;

      countEl.textContent = unread > 0 ? String(unread) : "";
      countEl.hidden = unread === 0;

      bell.classList.toggle("has-notifications", unread > 0);
      bell.setAttribute(
        "aria-label",
        unread > 0
          ? `View notifications, ${unread} unread`
          : "View notifications"
      );

      listEl.replaceChildren();
      listEl.hidden = notifications.length === 0;
      emptyEl.hidden = notifications.length !== 0;
      clearBtn.disabled = notifications.length === 0;

      notifications.forEach(item => {
        const link = document.createElement("a");

        link.className =
          `notification-item notification-${item.level || "info"}` +
          (item.read ? " is-read" : " is-unread");

        // Relative links open the requested feature, not Dashboard.
        link.href = item.href || "dashboard.html";

        const dot = document.createElement("span");
        dot.className = "notification-dot";
        dot.setAttribute("aria-hidden", "true");

        const copy = document.createElement("span");
        copy.className = "notification-copy";

        const title = document.createElement("strong");
        title.className = "notification-title";
        title.textContent = item.title || "Notification";

        const message = document.createElement("span");
        message.className = "notification-message";
        message.textContent = item.message || "";

        const time = document.createElement("span");
        time.className = "notification-time";
        time.textContent = item.time || "Recently";

        copy.append(title, message, time);
        link.append(dot, copy);

        link.addEventListener("click", () => {
          notifications = notifications.map(entry =>
            entry.id === item.id
              ? { ...entry, read: true }
              : entry
          );

          saveNotifications();
        });

        listEl.appendChild(link);
      });

      if (!panel.hidden) positionPanel();
    }

    function openPanel() {
      panel.hidden = false;
      bell.setAttribute("aria-expanded", "true");

      renderNotifications();
      positionPanel();
    }

    function closePanel() {
      panel.hidden = true;
      bell.setAttribute("aria-expanded", "false");
    }

    // The bell must not navigate or trigger a link's default action.
    bell.addEventListener("click", event => {
      event.preventDefault();
      event.stopImmediatePropagation();

      if (panel.hidden) {
        openPanel();
      } else {
        closePanel();
      }
    }, true);

    // Clicking inside the panel must not close it accidentally.
    panel.addEventListener("click", event => {
      event.stopPropagation();
    });

    document.addEventListener("click", event => {
      if (
        !panel.hidden &&
        !panel.contains(event.target) &&
        !bell.contains(event.target)
      ) {
        closePanel();
      }
    });

    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !panel.hidden) {
        closePanel();
        bell.focus({ preventScroll: true });
      }
    });

    // Close the overlay during scrolling/resizing to avoid
    // a panel floating away from its bell.
    window.addEventListener("scroll", () => {
      if (!panel.hidden) closePanel();
    }, { passive: true });

    window.addEventListener("resize", () => {
      if (!panel.hidden) closePanel();
    });

    clearBtn.addEventListener("click", () => {
      notifications = [];
      saveNotifications();
      renderNotifications();
    });

    restoreBtn.addEventListener("click", () => {
      notifications = defaultNotifications.map(item => ({
        ...item,
        read: false
      }));

      saveNotifications();
      renderNotifications();
    });

    bell.setAttribute("aria-controls", panel.id);
    bell.setAttribute("aria-expanded", "false");

    renderNotifications();
  }

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      initializeNotifications,
      { once: true }
    );
  } else {
    initializeNotifications();
  }
})();

