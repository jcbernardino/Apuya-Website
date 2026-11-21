
/* =========================================================
   APUYA: DSS — BRANCH MANAGER INTERFACE
   File: public/js/branch-manager.js

   Handles:
   - Sidebar navigation and mobile toggle
   - Search and table filtering
   - Notification dropdown
   - Modal open/close controls
   - Logout through the existing Data layer
   - Current date and time display

   Note: Database operations and role authorization must
   remain enforced by your existing backend/Supabase setup.
   ========================================================= */

document.addEventListener("DOMContentLoaded", async () => {
  "use strict";

  // ---------------------------------------------------------
  // VERIFY LOGIN AND BRANCH MANAGER ROLE
  // ---------------------------------------------------------

  if (window.Data && window.Data.ready) {
    await window.Data.ready;

    const user = window.Data.user;

    // Redirect users who are not signed in.
    if (!user) {
      window.location.replace("index.html");
      return;
    }

    // Branch Managers use the shared portal; its role rules hide unavailable modules.
    if (user.role === "branch_manager") {
      window.location.replace("dashboard.html");
      return;
    }

    if (user.role !== "branch_manager") {
      const destinations = {
        owner: "dashboard.html",
        inventory_checker: "inventory-tanks.html"
      };

      window.location.replace(
        destinations[user.role] || "index.html?denied=1"
      );
      return;
    }

    // Display the authenticated user's information.
    const nameEl = document.getElementById("sidebarUserName");
    const branchEl = document.getElementById("sidebarBranchName");
    const avatarEl = document.getElementById("sidebarAvatar");
    const welcomeEl = document.getElementById("welcomeName");
    const overviewBranchEl =
      document.getElementById("overviewBranchName");

    const userName = user.name || "Branch Manager";
    const branchName = user.branch || "Unassigned Branch";

    if (nameEl) nameEl.textContent = userName;
    if (branchEl) branchEl.textContent = branchName;
    if (welcomeEl) welcomeEl.textContent = userName;

    if (overviewBranchEl) {
      overviewBranchEl.textContent = branchName;
    }

    if (avatarEl) {
      avatarEl.textContent = userName
        .split(/\s+/)
        .filter(Boolean)
        .map(part => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();
    }
  }

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  const $$ = (selector, root = document) =>
    Array.from(root.querySelectorAll(selector));

  
  // ---------------------------------------------------------
  // SIDEBAR TOGGLE — shared Admin sidebar behavior
  // ---------------------------------------------------------

  const sidebar = document.getElementById("branchSidebar");
  const sidebarToggle = document.getElementById("sidebarToggle");
  const backdrop = document.getElementById("backdrop");

  function setSidebarOpen(open) {
    if (!sidebar || !sidebarToggle) return;

    sidebar.classList.toggle("is-open", open);
    sidebarToggle.setAttribute("aria-expanded", String(open));

    if (backdrop) {
      backdrop.classList.toggle("is-visible", open);
      backdrop.setAttribute("aria-hidden", String(!open));
    }

    const filterToggle = document.getElementById("apuyaFilterToggle");
    if (filterToggle) {
      if (open && filterToggle.getAttribute("aria-expanded") === "true") {
        filterToggle.click();
      }
      filterToggle.disabled = open;
    }
  }

  window.apuyaSetBranchSidebarOpen = setSidebarOpen;

  if (sidebar && sidebarToggle) {
    sidebarToggle.addEventListener("click", () => {
      setSidebarOpen(!sidebar.classList.contains("is-open"));
    });

    if (backdrop) {
      backdrop.addEventListener("click", () => setSidebarOpen(false));
    }

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && sidebar.classList.contains("is-open")) {
        setSidebarOpen(false);
      }
    });

    // Close the off-canvas sidebar on mobile when clicking outside it.
    document.addEventListener("click", (event) => {
      const isMobile = window.matchMedia("(max-width: 720px)").matches;

      if (
        isMobile &&
        sidebar.classList.contains("is-open") &&
        !sidebar.contains(event.target) &&
        !sidebarToggle.contains(event.target)
      ) {
        setSidebarOpen(false);
      }
    });
  }


  // ---------------------------------------------------------
  // 2. SIDEBAR NAVIGATION
  // Use ordinary links such as:
  // <a href="branch-manager.html">Dashboard</a>
  // <a href="inventory-tanks.html">Inventory & Tanks</a>
  // ---------------------------------------------------------

  const currentPage = window.location.pathname
    .split("/")
    .pop()
    .toLowerCase();

  $$(".sidebar a[href]").forEach((link) => {
    const href = link.getAttribute("href");

    if (!href || href.startsWith("#") || href.startsWith("javascript:")) {
      return;
    }

    try {
      const target = new URL(href, window.location.href);

      if (
        target.origin === window.location.origin &&
        target.pathname.split("/").pop().toLowerCase() === currentPage
      ) {
        link.classList.add("active");
        link.setAttribute("aria-current", "page");
      }
    } catch (error) {
      console.warn("Could not check sidebar link:", href, error);
    }
  });

  // ---------------------------------------------------------
  // 3. SEARCH / TABLE FILTERING
  //
  // Add id="branchSearch" to the search input.
  // Add id="branchTable" to the table you want to filter.
  // This filters existing rows; it does not fetch database data.
  // ---------------------------------------------------------

  const searchInput = $("#branchSearch");
  const searchableTable = $("#branchTable");

  if (searchInput && searchableTable) {
    searchInput.addEventListener("input", () => {
      const query = searchInput.value.trim().toLowerCase();

      $$("tbody tr", searchableTable).forEach((row) => {
        const matches = row.textContent.toLowerCase().includes(query);
        row.hidden = !matches;
      });
    });
  }

  // Optional: any input with data-table-search="#someTable"
  // can filter the table specified by its attribute.
  $$("[data-table-search]").forEach((input) => {
    const selector = input.getAttribute("data-table-search");
    const table = selector ? $(selector) : null;

    if (!table) return;

    input.addEventListener("input", () => {
      const query = input.value.trim().toLowerCase();

      $$("tbody tr", table).forEach((row) => {
        row.hidden = !row.textContent.toLowerCase().includes(query);
      });
    });
  });

  // ---------------------------------------------------------
  // 4. NOTIFICATION DROPDOWN
  //
  // Expected HTML:
  // <button id="notificationBtn" type="button">Notifications</button>
  // <div id="notificationPanel" hidden>...</div>
  //
  // Use a real button, not a link to dashboard.html.
  // ---------------------------------------------------------

  const notificationBtn = $("#notificationBtn");
  const notificationPanel = $("#notificationPanel");
  const clearNotificationsBtn = $("#clearNotifications");

  if (notificationBtn && notificationPanel) {
    notificationPanel.hidden = true;

    notificationBtn.setAttribute("aria-expanded", "false");

    notificationBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();

      const willOpen = notificationPanel.hidden;

      notificationPanel.hidden = !willOpen;
      notificationBtn.setAttribute("aria-expanded", String(willOpen));
    });

    notificationPanel.addEventListener("click", (event) => {
      event.stopPropagation();
    });

    document.addEventListener("click", (event) => {
      if (
        !notificationPanel.hidden &&
        !notificationPanel.contains(event.target) &&
        !notificationBtn.contains(event.target)
      ) {
        notificationPanel.hidden = true;
        notificationBtn.setAttribute("aria-expanded", "false");
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !notificationPanel.hidden) {
        notificationPanel.hidden = true;
        notificationBtn.setAttribute("aria-expanded", "false");
        notificationBtn.focus();
      }
    });
  }

  if (clearNotificationsBtn && notificationPanel) {
    clearNotificationsBtn.addEventListener("click", (event) => {
      event.preventDefault();

      // This clears displayed notification items only.
      // Persistent notifications need a database operation.
      const items = $$("[data-notification-item]", notificationPanel);

      items.forEach((item) => item.remove());

      const emptyMessage = $("#emptyNotifications", notificationPanel);

      if (emptyMessage) {
        emptyMessage.hidden = false;
      }
    });
  }

  // ---------------------------------------------------------
  // 5. MODALS
  //
  // Open button: data-modal-open="addItemModal"
  // Modal:       id="addItemModal"
  // Close button inside modal: data-modal-close
  //
  // The form's actual save operation must be implemented
  // separately using the project's data layer.
  // ---------------------------------------------------------

  $$("[data-modal-open]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();

      const modalId = button.getAttribute("data-modal-open");
      const modal = modalId ? document.getElementById(modalId) : null;

      if (!modal) {
        console.warn("Modal not found:", modalId);
        return;
      }

      modal.hidden = false;
      modal.setAttribute("aria-hidden", "false");

      const focusable = $(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
        modal
      );

      if (focusable) focusable.focus();
    });
  });

  $$("[data-modal-close]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();

      const modal = button.closest("[data-modal]") || button.closest(".modal");

      if (modal) {
        modal.hidden = true;
        modal.setAttribute("aria-hidden", "true");
      }
    });
  });

  $$("[data-modal], .modal").forEach((modal) => {
    modal.addEventListener("click", (event) => {
      if (event.target === modal && modal.hasAttribute("data-close-on-backdrop")) {
        modal.hidden = true;
        modal.setAttribute("aria-hidden", "true");
      }
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;

    $$("[data-modal], .modal").forEach((modal) => {
      if (!modal.hidden) {
        modal.hidden = true;
        modal.setAttribute("aria-hidden", "true");
      }
    });
  });

  // ---------------------------------------------------------
  // 6. LOGOUT
  //
  // Add id="logoutBtn" to the logout button.
  // Uses the existing window.Data.auth.signOut() if available.
  // ---------------------------------------------------------

  const logoutBtn = $("#logoutBtn");

  if (logoutBtn) {
    logoutBtn.addEventListener("click", async (event) => {
      event.preventDefault();

      if (logoutBtn.dataset.processing === "true") return;

      const confirmed = window.confirm("Are you sure you want to log out?");
      if (!confirmed) return;

      logoutBtn.dataset.processing = "true";
      logoutBtn.disabled = true;

      try {
        if (
          window.Data &&
          window.Data.auth &&
          typeof window.Data.auth.signOut === "function"
        ) {
          await window.Data.auth.signOut();
        } else {
          throw new Error(
            "The existing Data.auth.signOut() function is unavailable."
          );
        }

        window.location.replace("index.html");
      } catch (error) {
        console.error("Logout failed:", error);

        window.alert(
          "Logout failed. Please check your connection and try again."
        );

        logoutBtn.disabled = false;
        delete logoutBtn.dataset.processing;
      }
    });
  }

  // ---------------------------------------------------------
  // 7. DATE AND TIME
  //
  // Optional HTML:
  // <span id="currentDate"></span>
  // <span id="currentTime"></span>
  // ---------------------------------------------------------

  const dateElement = $("#currentDate");
  const timeElement = $("#currentTime");

  function updateClock() {
    const now = new Date();

    if (dateElement) {
      dateElement.textContent = now.toLocaleDateString("en-PH", {
        year: "numeric",
        month: "short",
        day: "2-digit"
      });
    }

    if (timeElement) {
      timeElement.textContent = now.toLocaleTimeString("en-PH", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });
    }
  }

  updateClock();
  window.setInterval(updateClock, 1000);

  // ---------------------------------------------------------
  // 8. DEMO STATUS MESSAGES
  //
  // Add data-status-message="Your message" to a button
  // and include <div id="branchStatusMessage" role="status"></div>
  // in your HTML.
  //
  // This provides feedback only; it does not save records.
  // ---------------------------------------------------------

  const statusMessage = $("#branchStatusMessage");

  $$("[data-status-message]").forEach((button) => {
    button.addEventListener("click", () => {
      if (!statusMessage) return;

      statusMessage.textContent =
        button.getAttribute("data-status-message") || "Action selected.";

      statusMessage.hidden = false;
    });
  });

  console.info("APUYA Branch Manager JavaScript initialized.");
});
