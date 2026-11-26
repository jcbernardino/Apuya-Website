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

  const tableLoadStates = new WeakMap();

  function finishTableLoad(body) {
    const state = body && tableLoadStates.get(body);
    if (!state) return false;
    window.clearTimeout(state.timer);
    tableLoadStates.delete(body);
    body.setAttribute("aria-busy", "false");
    return true;
  }

  function beginTableLoad(body, columns, label) {
    if (!body) return { isCurrent: () => false, finish: () => false, fail: () => false };
    const previousState = tableLoadStates.get(body);
    if (previousState) window.clearTimeout(previousState.timer);
    const state = { timer: 0 };
    tableLoadStates.set(body, state);
    body.setAttribute("aria-busy", "true");
    state.timer = window.setTimeout(() => {
      if (tableLoadStates.get(body) !== state) return;
      const count = Math.max(3, Math.min(6, body.rows.length || 3));
      const rows = Array.from({ length: count }, (_, rowIndex) => {
        const row = document.createElement("tr");
        row.className = "apuya-table-loading-row";
        for (let columnIndex = 0; columnIndex < columns; columnIndex += 1) {
          const cell = document.createElement("td");
          if (rowIndex === 0 && columnIndex === 0) {
            const status = document.createElement("span");
            status.className = "sr-only";
            status.textContent = label;
            cell.appendChild(status);
          }
          const bar = document.createElement("span");
          bar.className = "apuya-table-skeleton";
          bar.setAttribute("aria-hidden", "true");
          bar.style.width = ["68%", "82%", "56%", "74%", "62%", "88%"][(rowIndex + columnIndex) % 6];
          cell.appendChild(bar);
          row.appendChild(cell);
        }
        return row;
      });
      body.replaceChildren(...rows);
    }, 150);
    const isCurrent = () => tableLoadStates.get(body) === state;
    const finish = () => isCurrent() && finishTableLoad(body);
    const fail = (message, retry) => {
      if (!finish()) return false;
      const row = document.createElement("tr");
      row.className = "apuya-table-error-row";
      const cell = document.createElement("td");
      cell.colSpan = Math.max(1, Number(columns) || 1);
      const content = document.createElement("div");
      content.className = "apuya-table-error-content";
      const copy = document.createElement("span");
      copy.textContent = message;
      content.appendChild(copy);
      if (typeof retry === "function") {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "apuya-table-retry";
        button.textContent = "Retry";
        button.addEventListener("click", retry, { once: true });
        content.appendChild(button);
      }
      cell.appendChild(content);
      row.appendChild(cell);
      body.replaceChildren(row);
      return true;
    };
    return { isCurrent, finish, fail };
  }

  return { toast: toast, confirm: confirmDialog, beginTableLoad: beginTableLoad, finishTableLoad: finishTableLoad };
})();

/* ------------------------------------------------------------------
   Page shell behavior
   ------------------------------------------------------------------ */
document.addEventListener("DOMContentLoaded", () => {
  // Warm a module page on intent, without intercepting its normal navigation.
  const moduleNav = document.querySelector(".sidebar-nav");
  const saveData = Boolean(navigator.connection && navigator.connection.saveData);
  const prefetchedModules = new Set();
  const initialModuleUrl = new URL(window.location.href);
  const initialDocumentTitle = document.title;
  let navigationPending = false;
  let activeModuleFrame = null;
  let navigationProgress = null;
  let navigationProgressTimer = 0;

  function showNavigationProgress() {
    if (!navigationProgress) {
      navigationProgress = document.createElement("div");
      navigationProgress.id = "apuyaNavigationProgress";
      navigationProgress.className = "apuya-navigation-progress";
      navigationProgress.setAttribute("role", "status");
      navigationProgress.setAttribute("aria-live", "polite");
      navigationProgress.setAttribute("aria-atomic", "true");
      navigationProgress.innerHTML = '<span class="apuya-navigation-progress-bar" aria-hidden="true"></span><span class="sr-only">Opening the selected page</span>';
      document.body.appendChild(navigationProgress);
    }
    window.clearTimeout(navigationProgressTimer);
    navigationProgressTimer = window.setTimeout(() => { navigationProgress.hidden = false; }, 150);
  }

  function hideNavigationProgress() {
    window.clearTimeout(navigationProgressTimer);
    navigationProgressTimer = 0;
    if (navigationProgress) navigationProgress.hidden = true;
  }

  if (moduleNav) {
    const currentPath = window.location.pathname.replace(/\/+$/, "").toLowerCase();
    moduleNav.querySelectorAll("a.nav-item[href]").forEach((link) => {
      const href = link.getAttribute("href");
      let isCurrentPage = false;

      if (href && !link.hasAttribute("data-soon")) {
        try {
          const target = new URL(href, window.location.href);
          isCurrentPage =
            target.origin === window.location.origin &&
            target.pathname.replace(/\/+$/, "").toLowerCase() === currentPath;
        } catch {
          isCurrentPage = false;
        }
      }

      link.classList.toggle("is-active", isCurrentPage);
      if (isCurrentPage) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    });
    moduleNav.querySelectorAll(".nav-item[title]").forEach((link) => {
      link.dataset.tooltip = link.getAttribute("title") || "";
      link.removeAttribute("title");
    });
  }

  function getModuleUrl(link) {
    if (!link || link.hasAttribute("data-soon") || link.hasAttribute("download")) return null;

    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin || !/\.html?$/i.test(url.pathname)) return null;
    return url;
  }

  function prefetchModule(link) {
    if (!moduleNav || saveData) return;

    const url = getModuleUrl(link);
    if (!url || url.pathname === window.location.pathname) return;

    url.hash = "";
    if (prefetchedModules.has(url.href)) return;
    prefetchedModules.add(url.href);

    const hint = document.createElement("link");
    hint.rel = "prefetch";
    hint.href = url.href;
    document.head.appendChild(hint);
  }

  function showNavigationToast(message) {
    const activePage = activeModuleFrame && activeModuleFrame.contentWindow;
    if (activePage && activePage.Portal) {
      activePage.Portal.toast(message, 4000);
      return;
    }
    Portal.toast(message, 4000);
  }

  function waitForModuleReady(frame, targetUrl) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timeoutId;

      function finish(error, finalUrl) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        frame.removeEventListener("load", handleLoad);
        frame.removeEventListener("error", handleError);
        if (error) reject(error);
        else resolve(finalUrl);
      }

      function handleError() {
        finish(new Error("The destination page could not be loaded."));
      }

      function handleLoad() {
        try {
          const child = frame.contentWindow;
          const childUrl = new URL(child.location.href);
          if (childUrl.origin !== targetUrl.origin || !/\.html?$/i.test(childUrl.pathname)) {
            finish(new Error("The destination left the APUYA app."));
            return;
          }

          const ready = child.Data ? child.Data.ready : Promise.resolve(true);
          Promise.resolve(ready).then(() => {
            const finalUrl = new URL(child.location.href);
            if (finalUrl.origin !== targetUrl.origin || !/\.html?$/i.test(finalUrl.pathname)) {
              finish(new Error("The destination left the APUYA app."));
              return;
            }

            if (child.document.documentElement.classList.contains("auth-pending")) {
              finish(new Error("The destination is still checking access."));
              return;
            }

            finish(null, finalUrl);
          }).catch(finish);
        } catch (err) {
          finish(err);
        }
      }

      timeoutId = window.setTimeout(
        () => finish(new Error("The destination page took too long to load.")),
        12000
      );
      frame.addEventListener("load", handleLoad);
      frame.addEventListener("error", handleError);
      frame.src = targetUrl.href;
    });
  }


  async function navigateModule(href, options) {
    const settings = options || {};
    const targetUrl = new URL(href, window.location.href);
    if (targetUrl.origin !== window.location.origin || !/\.html?$/i.test(targetUrl.pathname)) {
      window.location.assign(targetUrl.href);
      return false;
    }

    const currentUrl = activeModuleFrame
      ? new URL(activeModuleFrame.contentWindow.location.href)
      : new URL(initialModuleUrl.href);
    if (targetUrl.pathname === currentUrl.pathname && targetUrl.search === currentUrl.search) {
      const activeUrl = activeModuleFrame
        ? new URL(activeModuleFrame.contentWindow.location.href)
        : currentUrl;

      if (targetUrl.hash !== activeUrl.hash) {
        if (settings.pushHistory !== false && targetUrl.href !== currentUrl.href) {
          window.history.pushState({ apuyaModule: true }, "", targetUrl.href);
        }

        if (activeModuleFrame) {
          activeModuleFrame.contentWindow.location.hash = targetUrl.hash;
        } else if (targetUrl.hash) {
          const anchor = document.getElementById(decodeURIComponent(targetUrl.hash.slice(1)));
          if (anchor) anchor.scrollIntoView({ behavior: "smooth" });
        } else {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      }
      return true;
    }

    // Local file pages use normal navigation because Chromium blocks same-folder iframe inspection.
    if (window.location.protocol === "file:") {
      window.location.assign(targetUrl.href);
      return true;
    }
    if (navigationPending) return false;
    navigationPending = true;
    showNavigationProgress();

    let frame = null;
    try {
      const auth = window.Data && Data.auth;
      if (auth && typeof auth.prepareNavigation === "function") {
        try {
          const prepared = await auth.prepareNavigation();
          if (!prepared) {
            console.warn("[APUYA] Navigation precheck did not finish; destination page will verify access.");
          }
        } catch (err) {
          console.warn("[APUYA] Navigation precheck failed; destination page will verify access.", err);
        }
      }

      frame = document.createElement("iframe");
      frame.title = "APUYA module";
      frame.className = "apuya-module-frame";
      frame.tabIndex = 0;
      frame.allow = "fullscreen";
      frame.allowFullscreen = true;
      frame.style.cssText =
        "position:fixed;inset:0;width:100vw;height:100vh;border:0;z-index:2147483000;background:#f4fbfb;visibility:hidden;opacity:1";
      document.body.appendChild(frame);

      const finalUrl = await waitForModuleReady(frame, targetUrl);
      if (window.Access && frame.contentDocument) {
        window.Access.apply(frame.contentDocument);
      }
      if (
        finalUrl.pathname === currentUrl.pathname &&
        finalUrl.search === currentUrl.search &&
        finalUrl.hash === currentUrl.hash
      ) {
        frame.remove();
        return false;
      }

      const previousFrame = activeModuleFrame;
      activeModuleFrame = frame;
      frame.style.visibility = "visible";
      if (settings.pushHistory !== false) {
        window.history.pushState({ apuyaModule: true }, "", finalUrl.href);
      } else if (finalUrl.href !== window.location.href) {
        window.history.replaceState({ apuyaModule: true }, "", finalUrl.href);
      }

      document.title = frame.contentDocument.title || document.title;
      frame.contentWindow.focus();
      if (previousFrame) previousFrame.remove();
      return true;
    } catch (err) {
      if (frame) frame.remove();
      console.error("[APUYA] Module navigation failed:", err);
      showNavigationToast("That page did not open. Your current page is still here; please try again.");

      if (settings.fromPopState) {
        const visibleUrl = activeModuleFrame
          ? activeModuleFrame.contentWindow.location.href
          : initialModuleUrl.href;
        window.history.replaceState({ apuyaModule: Boolean(activeModuleFrame) }, "", visibleUrl);
        document.title = activeModuleFrame
          ? activeModuleFrame.contentDocument.title
          : initialDocumentTitle;
      }
      return false;
    } finally {
      hideNavigationProgress();
      navigationPending = false;
    }
  }

  function navigateInApp(href) {
    const router = window !== window.top && window.top.ApuyaNavigator;
    return router ? router.navigate(href) : navigateModule(href);
  }
  function handleModuleNavigation(event) {
    const link = event.target instanceof Element
      ? event.target.closest("a[href]")
      : null;
    if (
      !link ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (link.target && link.target !== "_self")
    ) return;

    const url = getModuleUrl(link);
    if (!url) return;

    event.preventDefault();
    void navigateInApp(url.href);
  }

  if (moduleNav) {
    moduleNav.addEventListener("pointerover", (event) => {
      const link = event.target instanceof Element ? event.target.closest("a.nav-item[href]") : null;
      if (link && !link.contains(event.relatedTarget)) prefetchModule(link);
    });
    moduleNav.addEventListener("focusin", (event) => {
      const link = event.target instanceof Element ? event.target.closest("a.nav-item[href]") : null;
      prefetchModule(link);
    });
  }

  document.addEventListener("click", handleModuleNavigation);

  if (window === window.top) {
    window.ApuyaNavigator = {
      navigate: (href) => navigateModule(href)
    };

    window.addEventListener("popstate", () => {
      const targetUrl = new URL(window.location.href);
      if (activeModuleFrame && targetUrl.href === initialModuleUrl.href) {
        activeModuleFrame.remove();
        activeModuleFrame = null;
        document.title = initialDocumentTitle;
        return;
      }

      if (!activeModuleFrame && targetUrl.href === initialModuleUrl.href) return;
      void navigateModule(targetUrl.href, { pushHistory: false, fromPopState: true });
    });
  }
  const sidebar = document.getElementById("sidebar");
  const toggle = document.getElementById("sidebarToggle");
  const menuBtn = document.getElementById("menuBtn");
  const backdrop = document.getElementById("backdrop");

  let activeSidebarTooltip = null;

  function hideSidebarTooltip(link) {
    if (!activeSidebarTooltip) return;
    if (link && activeSidebarTooltip.link !== link) return;

    const { element, link: activeLink, previousDescription } = activeSidebarTooltip;
    if (previousDescription) activeLink.setAttribute("aria-describedby", previousDescription);
    else activeLink.removeAttribute("aria-describedby");
    element.remove();
    activeSidebarTooltip = null;
  }

  function showSidebarTooltip(link) {
    hideSidebarTooltip();
    if (!sidebar || sidebar.classList.contains("is-open")) return;

    const label = link && link.dataset.tooltip;
    if (!label) return;

    const tooltip = document.createElement("div");
    tooltip.className = "sidebar-module-tooltip";
    tooltip.id = "sidebarModuleTooltip";
    tooltip.setAttribute("role", "tooltip");
    tooltip.textContent = label;
    document.body.appendChild(tooltip);

    const linkRect = link.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const left = Math.max(8, Math.min(linkRect.right + 10, window.innerWidth - tooltipRect.width - 8));
    const top = Math.max(
      8,
      Math.min(linkRect.top + (linkRect.height - tooltipRect.height) / 2, window.innerHeight - tooltipRect.height - 8)
    );
    tooltip.style.left = left + "px";
    tooltip.style.top = top + "px";

    const previousDescription = link.getAttribute("aria-describedby") || "";
    link.setAttribute(
      "aria-describedby",
      (previousDescription ? previousDescription + " " : "") + tooltip.id
    );
    activeSidebarTooltip = { element: tooltip, link: link, previousDescription: previousDescription };
    window.requestAnimationFrame(() => {
      if (activeSidebarTooltip && activeSidebarTooltip.element === tooltip) {
        tooltip.classList.add("is-visible");
      }
    });
  }

  if (moduleNav) {
    moduleNav.addEventListener("pointerover", (event) => {
      const link = event.target instanceof Element ? event.target.closest("a.nav-item[href]") : null;
      if (link && !link.contains(event.relatedTarget)) showSidebarTooltip(link);
    });
    moduleNav.addEventListener("pointerout", (event) => {
      const link = event.target instanceof Element ? event.target.closest("a.nav-item[href]") : null;
      if (link && !link.contains(event.relatedTarget)) hideSidebarTooltip(link);
    });
    moduleNav.addEventListener("focusin", (event) => {
      const link = event.target instanceof Element ? event.target.closest("a.nav-item[href]") : null;
      if (link) showSidebarTooltip(link);
    });
    moduleNav.addEventListener("focusout", (event) => {
      const link = event.target instanceof Element ? event.target.closest("a.nav-item[href]") : null;
      if (link && !link.contains(event.relatedTarget)) hideSidebarTooltip(link);
    });
  }
  function setSidebar(open) {
    if (!sidebar) return;
    if (open) hideSidebarTooltip();
    sidebar.classList.toggle("is-open", open);
    if (backdrop) backdrop.classList.toggle("is-visible", open);

    const filterToggle = document.getElementById("apuyaFilterToggle");
    if (filterToggle) {
      if (open && filterToggle.getAttribute("aria-expanded") === "true") {
        filterToggle.click();
      }
      filterToggle.disabled = open;
    }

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
        void navigateInApp(new URL("index.html", window.location.href).href);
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
      if (document.querySelector(".ims-page")) {
        window.dispatchEvent(new CustomEvent("apuya:ims-refresh"));
      } else {
        Portal.toast("Dashboard view refreshed. Check IMS Integration & Validation for incoming IMS records.");
      }
    });
  }

  // The header chain icon opens the live IMS connection panel.
  const linkBtn = document.getElementById("linkBtn");
  if (linkBtn) {
    const modal = document.createElement("div");
    modal.className = "ims-connect-overlay";
    modal.id = "apuyaImsConnectModal";
    modal.hidden = true;
    modal.innerHTML = `
      <section class="ims-connect-dialog" role="dialog" aria-modal="true" aria-labelledby="imsConnectTitle">
        <header class="ims-connect-header">
          <h2 id="imsConnectTitle">IMS Sync</h2>
          <button type="button" class="ims-connect-collapse" aria-label="Collapse IMS Sync panel" aria-expanded="true"><svg class="icon"><use href="#icon-chevron-down"></use></svg></button>
        </header>
        <div class="ims-connect-body" id="imsConnectContent">
          <p class="ims-connect-eyebrow">Available System</p>
          <button type="button" class="ims-connect-system-row" id="imsConnectRefresh" aria-label="Check iWeb Apuya - IMS for updates">
            <span class="ims-connect-system-icon"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2" fill="none" stroke="currentColor" stroke-width="2"></rect><line x1="10" y1="5.5" x2="14" y2="5.5" stroke="currentColor" stroke-width="1.5"></line><circle cx="12" cy="18.5" r=".8" fill="currentColor"></circle></svg></span>
            <span class="ims-connect-system-copy"><strong>iWeb Apuya - IMS</strong></span>
            <span class="ims-connect-status is-waiting" id="imsConnectStatus" aria-live="polite">Check feed</span>
          </button>
          <p class="ims-connect-detail" id="imsConnectDetail" aria-live="polite">Check whether source events have arrived in DSS. This does not start a sync on the IMS source.</p>
        </div>
      </section>`;
    document.body.appendChild(modal);

    function positionConnectionPanel() {
      if (modal.hidden) return;
      const dialog = modal.querySelector(".ims-connect-dialog");
      const anchor = linkBtn.getBoundingClientRect();
      const panelWidth = dialog.offsetWidth;
      const panelHeight = dialog.offsetHeight;
      const edge = 12;
      const left = Math.max(edge, Math.min(window.innerWidth - panelWidth - edge, anchor.right - panelWidth));
      const top = Math.max(edge, Math.min(window.innerHeight - panelHeight - edge, anchor.bottom + 12));
      modal.style.setProperty("--ims-connect-left", `${left}px`);
      modal.style.setProperty("--ims-connect-top", `${top}px`);
    }

    window.addEventListener("resize", positionConnectionPanel, { passive: true });
    window.addEventListener("scroll", positionConnectionPanel, { capture: true, passive: true });

    const status = modal.querySelector("#imsConnectStatus");
    const detail = modal.querySelector("#imsConnectDetail");
    const systemButton = modal.querySelector("#imsConnectRefresh");
    const connectionKey = "apuya.ims-link-verified-at";
    let realtimeChannel = null;
    let statusKind = "waiting";
    let connecting = false;
    let toastTimer = null;
    const successToast = document.createElement("div");
    successToast.className = "ims-connect-success-toast";
    successToast.hidden = true;
    successToast.setAttribute("role", "status");
    successToast.setAttribute("aria-live", "polite");
    successToast.innerHTML = '<span aria-hidden="true">✓</span><span id="imsConnectToastMessage"></span>';
    document.body.appendChild(successToast);
    const toastMessage = successToast.querySelector("#imsConnectToastMessage");

    function hasRecentVerification() {
      try {
        const timestamp = Number(window.sessionStorage.getItem(connectionKey));
        return Number.isFinite(timestamp) && Date.now() - timestamp < 60 * 60 * 1000;
      } catch (error) {
        return false;
      }
    }

    function rememberVerification(verified) {
      try {
        if (verified) window.sessionStorage.setItem(connectionKey, String(Date.now()));
        else window.sessionStorage.removeItem(connectionKey);
      } catch (error) {
        // The live connection check still works if storage is unavailable.
      }
    }

    function showSuccessToast(message) {
      toastMessage.textContent = message;
      successToast.hidden = false;
      successToast.classList.remove("is-visible");
      successToast.getBoundingClientRect();
      successToast.classList.add("is-visible");
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        successToast.classList.remove("is-visible");
        window.setTimeout(() => { successToast.hidden = true; }, 220);
      }, 3000);
    }

    function subscribeToImsUpdates() {
      const client = window.Data?.client;
      if (!client?.channel || realtimeChannel) return;
      realtimeChannel = client.channel("ims-header-status")
        .on("postgres_changes", { event: "*", schema: "public", table: "ims_live_records" }, () => {
          if (!modal.hidden) void refreshFeedStatus();
        })
        .subscribe();
    }

    const closeModal = () => {
      modal.hidden = true;
      if (realtimeChannel && window.Data?.client) {
        window.Data.client.removeChannel(realtimeChannel);
        realtimeChannel = null;
      }
    };
    const setConnection = (kind, label, message) => {
      statusKind = kind;
      status.className = `ims-connect-status is-${kind}`;
      status.textContent = label;
      detail.textContent = message;
    };

    async function refreshFeedStatus() {
      setConnection("checking", "Checking", "Checking whether IMS source events have reached the DSS mirror…");
      const dataApi = window.Data;
      if (!dataApi || dataApi.mode !== "supabase" || !dataApi.client) {
        setConnection("offline", "Not connected", "The DSS mirror could not be reached. Check your connection and sign-in, then retry.");
        return false;
      }
      try {
        await (dataApi.ready || Promise.resolve());
        const client = dataApi.client;
        const sourceLabels = {
          inventory_entries: "Inventory",
          tank_transactions: "Tank movements",
          daily_reports: "Daily reports"
        };
        const latestRows = await Promise.all(Object.keys(sourceLabels).map(async (source) => {
          const { data, error } = await client.from("ims_live_records")
            .select("source_event_at")
            .eq("source_table", source)
            .eq("is_deleted", false)
            .order("source_event_at", { ascending: false })
            .limit(1);
          if (error) throw error;
          return [source, data?.[0]?.source_event_at || null];
        }));
        const latestBySource = new Map(latestRows);
        const summary = Object.entries(sourceLabels).map(([source, label]) => {
          const value = latestBySource.get(source);
          const when = value ? new Date(value).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : "no event received";
          return `${label}: ${when}`;
        }).join(" · ");
        const hasEvents = latestRows.some(([, value]) => value);
        const detailMessage = hasEvents
          ? `${summary}. The DSS mirror is reachable. This check only reads DSS; check the IMS outbox for source sync delivery status.`
          : `The DSS mirror is reachable, but no IMS source events have arrived yet. ${summary}. Check the IMS outbox after saving a source record.`;
        setConnection("connected", "Connected", detailMessage);
        return true;
      } catch (error) {
        console.warn("[APUYA] IMS connection status check failed:", error);
        setConnection("offline", "Not connected", "Could not read the DSS mirror. Check your session, IMS Sync permission, or connection, then retry.");
        return false;
      }
    }

    async function checkDssFeed() {
      if (connecting) return;
      connecting = true;
      const alreadyVerified = statusKind === "connected";
      systemButton.disabled = true;
      systemButton.setAttribute("aria-label", "Checking iWeb Apuya - IMS for updates");
      setConnection("checking", "Checking…", "Reading the latest source events visible in DSS…");
      const checked = await refreshFeedStatus();
      if (checked) {
        rememberVerification(true);
        subscribeToImsUpdates();
        showSuccessToast(alreadyVerified ? "IMS Sync connection checked." : "Connected to the DSS mirror.");
      } else {
        rememberVerification(false);
      }
      systemButton.disabled = false;
      systemButton.setAttribute("aria-label", checked ? "Recheck iWeb Apuya - IMS" : "Retry iWeb Apuya - IMS check");
      connecting = false;
    }

    modal.querySelector(".ims-connect-collapse").addEventListener("click", (event) => {
      const button = event.currentTarget;
      const expanded = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!expanded));
      button.setAttribute("aria-label", expanded ? "Expand IMS Sync panel" : "Collapse IMS Sync panel");
      modal.querySelector("#imsConnectContent").hidden = expanded;
    });
    modal.addEventListener("click", (event) => { if (event.target === modal) closeModal(); });
    systemButton.addEventListener("click", checkDssFeed);
    linkBtn.setAttribute("aria-label", "Open IMS Sync");
    linkBtn.removeAttribute("title");
    linkBtn.addEventListener("click", () => {
      modal.hidden = false;
      positionConnectionPanel();
      if (hasRecentVerification()) {
        void refreshFeedStatus().then((connected) => {
          if (connected) subscribeToImsUpdates();
          else rememberVerification(false);
        });
      } else {
        setConnection("waiting", "Check feed", "Select the feed row to check whether IMS events have reached DSS.");
      }
      modal.querySelector(".ims-connect-collapse").focus();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !modal.hidden) closeModal();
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
        void navigateInApp(new URL("dashboard.html#alerts", window.location.href).href);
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
      let start = applied && applied.start <= today ? applied.start : null;
      let end = applied && applied.end <= today ? applied.end : null;
      if (start && end && end < start) end = null;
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
        '<div class="range-error" role="alert" aria-live="polite" hidden></div>' +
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
      const errorEl = overlay.querySelector(".range-error");

      function showError(message) {
        errorEl.textContent = message;
        errorEl.hidden = !message;
      }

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
        const currentMonth = new Date(today.getFullYear(), today.getMonth(), 1);
        overlay.querySelector('[data-nav="1"]').disabled = view >= currentMonth;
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
          btn.disabled = date > today;
          if (btn.disabled) {
            btn.setAttribute("aria-label", fullDate(date) + ", unavailable because it is in the future");
            btn.title = "Future dates cannot be selected";
          }

          btn.addEventListener("mouseenter", () => {
            if (!btn.disabled && start && !end) {
              hover = date;
              paint();
            }
          });
          btn.addEventListener("click", () => {
            if (date > today) {
              showError("Future dates aren't available. Choose today or an earlier date.");
              return;
            }
            showError("");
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
        if (start > today || finish > today || finish < start) {
          showError("Choose a valid date range on or before today.");
          return;
        }
        const maxDays = Number(dateRange.dataset.maxDays);
        const selectedDays = Math.floor((
          Date.UTC(finish.getFullYear(), finish.getMonth(), finish.getDate()) -
          Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())
        ) / 86400000) + 1;
        if (Number.isFinite(maxDays) && maxDays > 0 && selectedDays > maxDays) {
          showError("Choose a date range of " + maxDays + " days or less.");
          return;
        }
        applied = { start, end: finish };

        // Replace the "Select Date Range" text with the chosen dates.
        if (appliedOpt) appliedOpt.remove();
        appliedOpt = new Option(rangeText(start, finish, false), "custom-applied");
        dateRange.insertBefore(appliedOpt, customOpt);
        dateRange.value = "custom-applied";
        lastValue = "custom-applied";
        sync();

        close(true);
        Portal.toast("Date range set to " + rangeText(start, finish, true) + ".");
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
          "Date range set to " + dateRange.options[dateRange.selectedIndex].text + "."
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
   APUYA: DSS - Live notification center
   Alerts use the same IMS-backed model as the Dashboard; read state is per-user in DSS.
   ========================================================== */

(() => {
  function initializeNotifications() {
    const bell = document.getElementById("bellBtn");
    if (!bell || bell.dataset.notificationInitialized === "true") return;
    bell.dataset.notificationInitialized = "true";

    const panel = document.createElement("section");
    panel.id = "notificationPanel";
    panel.className = "notification-panel";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Notifications");
    panel.innerHTML = `
      <div class="notification-header">
        <strong>NOTIFICATIONS <span id="notificationCount" class="notification-count" hidden></span></strong>
        <button type="button" id="notificationClear" class="notification-clear" disabled>Mark all read</button>
      </div>
      <p id="notificationStatus" class="notification-status" role="status" aria-live="polite">Loading live alerts…</p>
      <div id="notificationList" class="notification-list"></div>
      <div id="notificationEmpty" class="notification-empty" hidden>
        <strong id="notificationEmptyTitle">You're all caught up!</strong>
        <span id="notificationEmptyMessage">No active alerts based on the synced IMS records.</span>
        <button type="button" id="notificationRetry">Refresh alerts</button>
      </div>
    `;
    document.body.appendChild(panel);

    const countEl = panel.querySelector("#notificationCount");
    const listEl = panel.querySelector("#notificationList");
    const emptyEl = panel.querySelector("#notificationEmpty");
    const emptyTitleEl = panel.querySelector("#notificationEmptyTitle");
    const emptyMessageEl = panel.querySelector("#notificationEmptyMessage");
    const statusEl = panel.querySelector("#notificationStatus");
    const clearBtn = panel.querySelector("#notificationClear");
    const retryBtn = panel.querySelector("#notificationRetry");
    let notifications = [];
    let refreshPromise = null;
    let refreshPending = false;
    let refreshTimer = 0;
    let pollTimer = 0;
    let channel = null;
    let busy = false;
    let hasLoaded = false;
    let lastError = "";

    function positionPanel() {
      const rect = bell.getBoundingClientRect();
      const width = Math.min(350, window.innerWidth - 24);
      panel.style.width = `${width}px`;
      const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
      const height = Math.min(panel.scrollHeight || 420, window.innerHeight - 24);
      let top = rect.bottom + 8;
      if (top + height > window.innerHeight - 12) top = rect.top - height - 8;
      panel.style.left = `${left}px`;
      panel.style.top = `${Math.max(12, Math.min(top, window.innerHeight - height - 12))}px`;
    }

    function setStatus(message, error) {
      statusEl.textContent = message || "";
      statusEl.hidden = !message;
      statusEl.classList.toggle("is-error", Boolean(error));
      statusEl.setAttribute("role", error ? "alert" : "status");
      lastError = error ? message : "";
    }

    function renderNotifications() {
      const unread = notifications.filter((item) => !item.read).length;
      countEl.textContent = unread ? String(unread) : "";
      countEl.hidden = unread === 0;
      bell.classList.toggle("has-notifications", unread > 0);
      bell.setAttribute("aria-label", lastError
        ? "Notifications unavailable. " + lastError
        : unread ? `View notifications, ${unread} unread` : "View notifications");
      listEl.replaceChildren();
      listEl.hidden = notifications.length === 0;
      emptyEl.hidden = notifications.length !== 0 || busy || !hasLoaded;
      if (lastError) {
        emptyTitleEl.textContent = "Alerts couldn't load";
        emptyMessageEl.textContent = "Refresh to retry loading live DSS alerts.";
      } else if (statusEl.textContent) {
        emptyTitleEl.textContent = "Some alert checks need more data";
        emptyMessageEl.textContent = statusEl.textContent;
      } else {
        emptyTitleEl.textContent = "You're all caught up!";
        emptyMessageEl.textContent = "No active alerts based on the synced IMS records.";
      }
      clearBtn.disabled = busy || unread === 0;
      retryBtn.disabled = busy;

      notifications.forEach((item) => {
        const link = document.createElement("a");
        link.className = `notification-item notification-${item.level}` + (item.read ? " is-read" : " is-unread");
        link.href = item.href;
        const dot = document.createElement("span");
        dot.className = "notification-dot";
        dot.setAttribute("aria-hidden", "true");
        const copy = document.createElement("span");
        copy.className = "notification-copy";
        const title = document.createElement("strong");
        title.className = "notification-title";
        title.textContent = item.title;
        const message = document.createElement("span");
        message.className = "notification-message";
        message.textContent = item.message;
        const time = document.createElement("span");
        time.className = "notification-time";
        time.textContent = item.time;
        copy.append(title, message, time);
        link.append(dot, copy);
        link.addEventListener("click", (event) => {
          event.preventDefault();
          void openAlert(item, link.href);
        });
        listEl.appendChild(link);
      });
      if (!panel.hidden) positionPanel();
    }

    async function loadNotifications() {
      if (refreshPromise) {
        refreshPending = true;
        return refreshPromise;
      }
      busy = true;
      setStatus("Loading live alerts…", false);
      renderNotifications();
      refreshPromise = (async () => {
        const data = window.Data;
        if (!data || data.mode !== "supabase" || !data.client) {
          notifications = [];
          setStatus("Live notifications are unavailable in offline demo mode. No sample alerts are shown.", true);
          return;
        }
        const result = await window.ApuyaDashboardAlerts.list();
        const keys = result.alerts.map((alert) => alert.key);
        const reads = await data.notificationReads.list(keys);
        const readKeys = new Set(reads.map((row) => row.notification_key));
        notifications = result.alerts.map((alert) => ({
          id: alert.key,
          title: alert.title,
          message: alert.description,
          time: alert.detectedAt,
          level: alert.severity === "Critical" ? "critical" : alert.severity === "Low" ? "warning" : "info",
          read: readKeys.has(alert.key),
          href: new URL("dashboard.html#alerts", window.location.href).href,
        }));
        const note = result.notices[0] || "";
        setStatus(note, false);
      })().catch((error) => {
        notifications = [];
        const message = String(error && error.message || "");
        const friendly = /session|jwt|auth/i.test(message)
          ? "Your DSS session expired. Sign in again, then refresh notifications."
          : /42501|row-level security|permission denied|schema cache|dss_notification_reads|does not exist/i.test(message)
            ? "Notification read-state setup is unavailable. Ask the administrator to apply the DSS notification migration and check your access."
            : /failed to fetch|network|offline/i.test(message)
              ? "Couldn't reach the DSS database. Check your connection and retry."
              : "Live alerts could not load. Check the DSS connection and retry.";
        setStatus(friendly, true);
      }).finally(() => {
        refreshPromise = null;
        busy = false;
        hasLoaded = true;
        renderNotifications();
        if (refreshPending) {
          refreshPending = false;
          scheduleRefresh();
        }
      });
      return refreshPromise;
    }

    async function openAlert(item, href) {
      try {
        await window.Data.notificationReads.markRead([item.id]);
        item.read = true;
        renderNotifications();
        window.location.assign(href);
      } catch (error) {
        setStatus("Couldn't save this alert's read status. Check your connection and retry.", true);
        renderNotifications();
      }
    }

    function scheduleRefresh() {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => { void loadNotifications(); }, 250);
    }

    function startPolling() {
      if (!pollTimer) pollTimer = window.setInterval(() => { if (!document.hidden) void loadNotifications(); }, 30000);
    }

    function connectRealtime() {
      const data = window.Data;
      if (!data?.client?.channel || !data.user || channel) {
        startPolling();
        return;
      }
      try {
        channel = data.client.channel("live-dashboard-notifications-" + data.user.id)
          .on("postgres_changes", { event: "*", schema: "public", table: "ims_live_records", filter: "source_table=eq.inventory_entries" }, scheduleRefresh)
          .on("postgres_changes", { event: "*", schema: "public", table: "ims_live_records", filter: "source_table=eq.tank_transactions" }, scheduleRefresh)
          .on("postgres_changes", { event: "*", schema: "public", table: "dss_notification_reads", filter: "user_id=eq." + data.user.id }, scheduleRefresh)
          .subscribe((state) => {
            if (state === "SUBSCRIBED") {
              window.clearInterval(pollTimer);
              pollTimer = 0;
            } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(state)) startPolling();
          });
      } catch (_) {
        startPolling();
      }
    }

    bell.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (panel.hidden) {
        panel.hidden = false;
        bell.setAttribute("aria-expanded", "true");
        positionPanel();
        void loadNotifications();
      } else {
        panel.hidden = true;
        bell.setAttribute("aria-expanded", "false");
      }
    }, true);
    panel.addEventListener("click", (event) => event.stopPropagation());
    document.addEventListener("click", (event) => {
      if (!panel.hidden && !panel.contains(event.target) && !bell.contains(event.target)) {
        panel.hidden = true;
        bell.setAttribute("aria-expanded", "false");
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !panel.hidden) {
        panel.hidden = true;
        bell.setAttribute("aria-expanded", "false");
        bell.focus({ preventScroll: true });
      }
    });
    window.addEventListener("scroll", () => {
      if (!panel.hidden) {
        panel.hidden = true;
        bell.setAttribute("aria-expanded", "false");
      }
    }, { passive: true });
    window.addEventListener("resize", () => {
      if (!panel.hidden) positionPanel();
    });
    clearBtn.addEventListener("click", async () => {
      const unread = notifications.filter((item) => !item.read);
      if (!unread.length || busy) return;
      busy = true;
      clearBtn.disabled = true;
      setStatus("Saving read status…", false);
      try {
        await window.Data.notificationReads.markRead(unread.map((item) => item.id));
        notifications.forEach((item) => { item.read = true; });
        setStatus("All current alerts marked as read.", false);
      } catch (_) {
        setStatus("Couldn't save read status. Check your connection and retry.", true);
      } finally {
        busy = false;
        renderNotifications();
      }
    });
    retryBtn.addEventListener("click", () => { void loadNotifications(); });
    bell.setAttribute("aria-controls", panel.id);
    bell.setAttribute("aria-expanded", "false");
    setStatus("Loading live alerts…", false);
    renderNotifications();

    const data = window.Data;
    Promise.resolve(data?.ready).then(() => {
      if (!window.Access || window.Access.can("kpi_dashboard")) {
        connectRealtime();
        return loadNotifications();
      }
      hasLoaded = true;
      setStatus("Your account does not have Dashboard alert access.", true);
      renderNotifications();
      return null;
    }).catch(() => {
      hasLoaded = true;
      setStatus("Couldn't verify your DSS session. Sign in again, then retry.", true);
      renderNotifications();
    });
    window.addEventListener("apuya:ims-refresh", scheduleRefresh);
    window.addEventListener("pagehide", () => {
      window.clearTimeout(refreshTimer);
      window.clearInterval(pollTimer);
      if (channel && window.Data?.client?.removeChannel) void window.Data.client.removeChannel(channel);
    }, { once: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeNotifications, { once: true });
  } else {
    initializeNotifications();
  }
})();
