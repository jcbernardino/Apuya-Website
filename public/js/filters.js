/* =========================================================
   APUYA DSS — GLOBAL FILTER
   Works with the existing search bars and module layouts.
   ========================================================= */

(() => {
  "use strict";

  const FILTER_PROVINCE = "Camarines Norte";

  const catalog = window.ApuyaImsCatalog;
  const BRANCHES = catalog.branches.map(([, name]) => ({ name, province: FILTER_PROVINCE }));


  const normalize = value =>
    String(value ?? "").trim().toLowerCase();

  const escapeHTML = value =>
    String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);

  function getRoleAndUser() {
    return {
      role: normalize(window.Data?.user?.role),
      branch: String(window.Data?.user?.branch || "").trim()
    };
  }

  function getDateRangeBounds(value) {
    if (!value) return null;

    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);

    const end = new Date(now);
    end.setHours(23, 59, 59, 999);

    switch (value) {
      case "today":
        break;

      case "week": {
        const day = (start.getDay() + 6) % 7;
        start.setDate(start.getDate() - day);
        break;
      }

      case "7d":
        start.setDate(start.getDate() - 6);
        break;

      case "30d":
        start.setDate(start.getDate() - 29);
        break;

      case "month":
        start.setDate(1);
        break;

      default:
        return null;
    }

    return { start, end };
  }

  function getRecordDate(element) {
    const raw =
      element.dataset.date ||
      element.dataset.createdAt ||
      element.dataset.transactionDate ||
      "";

    if (raw) {
      const parsed = new Date(raw);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }

    // Try to read an ISO date from the row text.
    const match = (element.textContent || "").match(
      /\b(20\d{2})-(\d{2})-(\d{2})\b/
    );

    if (!match) return null;

    const parsed = new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3])
    );

    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function initFilter() {
    const toolbar = document.querySelector(
      "main.content .toolbar, main .toolbar, .toolbar"
    );

    if (!toolbar) {
      console.warn(
        "[APUYA Filter] No toolbar found on this page. Filter was not inserted."
      );
      return;
    }

    if (document.getElementById("apuyaFilterRoot")) return;

    const searchInput = toolbar.querySelector(
      "#pageSearch, #branchSearch, input[type='search']"
    );

    const dateSelect = toolbar.querySelector("#dateRange");

    const root = document.createElement("div");
    root.id = "apuyaFilterRoot";
    root.className = "apuya-filter-root";

    root.innerHTML = `
      <button
        type="button"
        id="apuyaFilterToggle"
        class="apuya-filter-toggle"
        aria-label="Open filters"
        aria-expanded="false"
        aria-controls="apuyaFilterPanel"
        title="Filter records"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 6h16M7 12h10m-7 6h4"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"/>
          <circle cx="8" cy="6" r="1.4" fill="currentColor"/>
          <circle cx="15" cy="12" r="1.4" fill="currentColor"/>
          <circle cx="11" cy="18" r="1.4" fill="currentColor"/>
        </svg>
      </button>

      <div
        id="apuyaFilterPanel"
        class="apuya-filter-panel"
        hidden
      >
        <div class="apuya-filter-title">
          <strong>Filter</strong>
          <button type="button" id="apuyaFilterReset">
            Reset
          </button>
        </div>

        <div class="apuya-filter-grid">
          <label>
            <span>Province</span>
            <select id="apuyaProvince" disabled aria-label="Province fixed to Camarines Norte">
              <option value="${escapeHTML(FILTER_PROVINCE)}" selected>${escapeHTML(FILTER_PROVINCE)}</option>
            </select>
          </label>

          <label>
            <span>Branch</span>
            <select id="apuyaBranch">
              <option value="">All Branches</option>
              ${BRANCHES.map(item =>
                `<option value="${escapeHTML(item.name)}">${escapeHTML(catalog.branchOptionLabel(item.name))}</option>`
              ).join("")}
            </select>
          </label>

          <label class="apuya-filter-date">
            <span>Date Range</span>
            <select id="apuyaDateRange">
              <option value="">All Dates</option>
              <option value="today">Today</option>
              <option value="week">This Week</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="month">This Month</option>
            </select>
          </label>
        </div>

        <p id="apuyaFilterMessage" class="apuya-filter-message">
          Choose your filters and click Apply.
        </p>

        <div class="apuya-filter-footer">
          <button type="button" id="apuyaFilterApply">
            Apply Filters
          </button>
        </div>
      </div>
    `;

    // Keep the filter beside the search control in every filter-enabled module.
    const searchBox = searchInput?.closest(".search, .search-box");

    if (searchBox) {
      let searchGroup = searchBox.closest(".toolbar-search-group");

      if (!searchGroup) {
        searchGroup = document.createElement("div");
        searchGroup.className = "toolbar-search-group";
        searchBox.parentElement.insertBefore(searchGroup, searchBox);
        searchGroup.appendChild(searchBox);
      }

      searchGroup.appendChild(root);
    } else if (dateSelect) {
      dateSelect.insertAdjacentElement("beforebegin", root);
    } else {
      toolbar.appendChild(root);
    }

    const $ = id => document.getElementById(id);

    const toggle = $("apuyaFilterToggle");
    const panel = $("apuyaFilterPanel");
    const sidebar =
      document.getElementById("sidebar") ||
      document.getElementById("branchSidebar");

    toggle.disabled = Boolean(sidebar && sidebar.classList.contains("is-open"));

    const provinceSelect = $("apuyaProvince");
    provinceSelect.value = FILTER_PROVINCE;
    provinceSelect.disabled = true;
    const branchSelect = $("apuyaBranch");
    const dateFilter = $("apuyaDateRange");
    const message = $("apuyaFilterMessage");
    let customDateBounds = null;

    function syncToolbarDateSelect(value) {
      if (!dateSelect) return;
      const target = String(value || "");
      const hasOption = Array.from(dateSelect.options || []).some(opt => opt.value === target);
      dateSelect.value = hasOption ? target : "";
      dateSelect.classList.toggle("is-placeholder", dateSelect.value === "");
    }

    const { role, branch } = getRoleAndUser();
    const assignedBranch = catalog.branchLabel(branch);

    const isOwner = ["owner", "admin"].includes(role);
    const isBranchLimited = [
      "branch_manager",
      "inventory_checker"
    ].includes(role);

    // Restrict the visible filter choices for branch-level accounts.
    if (isBranchLimited && assignedBranch) {
      branchSelect.innerHTML = `
        <option value="${escapeHTML(assignedBranch)}">
          ${escapeHTML(assignedBranch)}
        </option>
      `;

      branchSelect.value = assignedBranch;
      branchSelect.disabled = true;
    } else if (!isOwner) {
      // Fail closed if role data is unavailable.
      provinceSelect.disabled = true;
      branchSelect.disabled = true;

      message.textContent =
        "Account role could not be verified. Please reload or contact the administrator.";
    }

    function getSelectedFilters() {
      return {
        province: provinceSelect.value,
        branch: isBranchLimited && assignedBranch
          ? assignedBranch
          : branchSelect.value,
        date: dateFilter.value,
        search: normalize(searchInput?.value || "")
      };
    }

    function matchesBranch(element, selected) {
      const rowText = normalize(element.textContent);
      const rowBranch = normalize(element.dataset.branch);
      const rowProvince = normalize(element.dataset.province);

      if (selected.branch) {
        if (rowBranch) {
          if (catalog.branchKey(rowBranch) !== catalog.branchKey(selected.branch)) return false;
        } else if (!rowText.includes(normalize(selected.branch))) {
          return false;
        }
      }

      if (selected.province) {
        if (rowProvince && rowProvince !== normalize(selected.province)) return false;

        if (!rowProvince) {
          const branch = BRANCHES.find(item =>
            rowText.includes(normalize(item.name))
          );

          if (branch && normalize(branch.province) !== normalize(selected.province)) {
            return false;
          }
        }
      }

      return true;
    }

    function matchesDate(element, selected) {
      let bounds = null;
      if (customDateBounds) {
        bounds = customDateBounds;
      } else if (selected.date) {
        bounds = getDateRangeBounds(selected.date);
      }
      if (!bounds) return true;

      const recordDate = getRecordDate(element);

      // Do not silently include records without dates in a date filter.
      if (!recordDate) return false;

      return (
        recordDate >= bounds.start &&
        recordDate <= bounds.end
      );
    }

    function matchesSearch(element, selected) {
      if (!selected.search) return true;

      return normalize(element.textContent)
        .includes(selected.search);
    }

    function collectUnmanagedRecords() {
      const records = new Set();

      document.querySelectorAll(
        "table tbody tr, [data-filter-item]"
      ).forEach(element => {
        // Dashboard and Analytics IMS aggregates already apply branch/date filters while building rows.
        // Let page handlers filter them without rejecting date-spanning rows that have no single date.
        if (element.closest("[data-filter-managed]")) return;

        if (element.matches("tr") && element.querySelector("td[colspan]")) {
          return;
        }

        records.add(element);
      });

      return records;
    }

    function countVisibleRecords(unmanagedRecords) {
      let visibleCount = 0;
      const seen = new Set();

      (unmanagedRecords || collectUnmanagedRecords()).forEach(element => {
        seen.add(element);
        if (!element.hidden) visibleCount++;
      });

      document.querySelectorAll(
        "[data-filter-managed] [data-filter-item]"
      ).forEach(element => {
        if (seen.has(element)) return;
        if (element.matches("tr") && element.querySelector("td[colspan]")) {
          return;
        }
        seen.add(element);
        if (!element.hidden) visibleCount++;
      });

      return visibleCount;
    }

    function updateMessageCount(unmanagedRecords) {
      message.textContent =
        `${countVisibleRecords(unmanagedRecords)} matching record(s) displayed.`;
    }

    function applyFilters(source) {
      const selected = getSelectedFilters();
      const records = collectUnmanagedRecords();

      records.forEach(element => {
        const matches =
          matchesSearch(element, selected) &&
          matchesBranch(element, selected) &&
          matchesDate(element, selected);

        element.hidden = !matches;
      });

      document.dispatchEvent(
        new CustomEvent("apuya:filters-applied", {
          detail: { ...selected, source: typeof source === "string" ? source : "api" }
        })
      );

      updateMessageCount(records);

      return selected;
    }

    toggle.addEventListener("click", () => {
      const willOpen = panel.hidden;

      if (willOpen) {
        updateMessageCount();
      }

      panel.hidden = !willOpen;

      toggle.setAttribute(
        "aria-expanded",
        String(willOpen)
      );
    });

    $("apuyaFilterApply").addEventListener("click", () => {
      customDateBounds = null;
      syncToolbarDateSelect(dateFilter.value);
      applyFilters("panel-apply");

      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    });

    $("apuyaFilterReset").addEventListener("click", () => {
      if (isOwner) {
        branchSelect.value = "";
      }

      dateFilter.value = "";
      customDateBounds = null;
      syncToolbarDateSelect("");

      if (isBranchLimited && assignedBranch) {
        branchSelect.value = assignedBranch;
      }

      applyFilters("panel-reset");
    });

    // Search updates results immediately.
    if (searchInput) {
      searchInput.addEventListener("input", () => applyFilters("search"));
    }

    // Keep the existing date dropdown working too.
    if (dateSelect) {
      dateSelect.addEventListener("change", () => {
        if (dateSelect.value === "custom" || dateSelect.value === "custom-applied") return;
        customDateBounds = null;
        dateFilter.value = dateSelect.value;
        applyFilters("date-select");
      });
    }

    document.addEventListener("daterange:change", event => {
      const detail = event.detail || {};
      if (!(detail.start instanceof Date) || !(detail.end instanceof Date)) return;
      const start = new Date(detail.start);
      start.setHours(0, 0, 0, 0);
      const end = new Date(detail.end);
      end.setHours(23, 59, 59, 999);
      customDateBounds = { start, end };
      dateFilter.value = "";
      applyFilters("custom-date");
    });

    // Close when clicking outside the dropdown.
    document.addEventListener("click", event => {
      if (!root.contains(event.target)) {
        panel.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
      }
    });

    window.ApuyaFilters = {
      apply: applyFilters,
      getSelected: getSelectedFilters
    };

    applyFilters();

    console.info("[APUYA Filter] Initialized successfully.");
  }

  async function start() {
    try {
      if (window.Data?.ready) {
        await window.Data.ready;
      }
    } catch (error) {
      console.error("[APUYA Filter] Account data failed to load:", error);
    }

    initFilter();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
