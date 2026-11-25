// APUYA: DSS - Dashboard KPI data and page behavior.
// The shared shell (sidebar, filters, toasts and topbar buttons) lives in portal.js.

(() => {
  "use strict";

  const PAGE_SIZE = 1000;
  const INVENTORY_SOURCE = "inventory_entries";
  const TANK_SOURCE = "tank_transactions";
  const REALTIME_CHANNEL = "dashboard-operational-kpis";
  const numberFormat = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 2 });
  const percentFormat = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 1 });

  function localDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function dateKey(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  }

  function shiftDay(date, amount) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);
  }

  function parseBusinessDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(year, month - 1, day);
    if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null;
    return dateKey(parsed);
  }

  function buildDateRange(value, customRange, now) {
    const today = localDay(now || new Date());
    if (value === "custom-applied" && customRange) {
      const start = localDay(customRange.start);
      const end = localDay(customRange.end);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start || end > today) return null;
      return { start, end, label: "Custom range" };
    }

    let start = today;
    let label = "";
    switch (value) {
      case "today":
        label = "Today";
        break;
      case "week": {
        const mondayOffset = (today.getDay() + 6) % 7;
        start = shiftDay(today, -mondayOffset);
        label = "This week";
        break;
      }
      case "7d":
        start = shiftDay(today, -6);
        label = "Last 7 days";
        break;
      case "30d":
        start = shiftDay(today, -29);
        label = "Last 30 days";
        break;
      case "month":
        start = new Date(today.getFullYear(), today.getMonth(), 1);
        label = "This month";
        break;
      default:
        return null;
    }

    return { start, end: today, label };
  }

  function previousDateRange(range) {
    const dayCount = Math.round((range.end - range.start) / 86400000) + 1;
    const end = shiftDay(range.start, -1);
    return { start: shiftDay(end, -(dayCount - 1)), end };
  }

  function normalizedQuantity(value) {
    if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
    if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  function normalizedBranchName(value) {
    return String(value || "").trim().replace(/[\s_]+/g, " ").toLocaleLowerCase();
  }

  function displayBranchName(value) {
    return String(value || "")
      .trim()
      .replace(/[\s_]+/g, " ")
      .split(" ")
      .filter(Boolean)
      .map((word) => word.charAt(0).toLocaleUpperCase() + word.slice(1).toLocaleLowerCase())
      .join(" ");
  }

  function uniqueLatestRows(rows, source) {
    const byId = new Map();
    rows.forEach((row) => {
      const id = String(row.source_record_id || "");
      if (!id) throw new Error("An IMS " + source + " record is missing its source ID.");
      const current = byId.get(id);
      const currentTime = Date.parse(current && current.source_event_at || "") || 0;
      const nextTime = Date.parse(row.source_event_at || "") || 0;
      if (!current || nextTime >= currentTime) byId.set(id, row);
    });
    return Array.from(byId.values());
  }

  function rangeContains(range, key) {
    return key >= dateKey(range.start) && key <= dateKey(range.end);
  }

  function summarizeSales(rows, range, selectedBranch, referenceDay) {
    let total = 0;
    let count = 0;
    let invalid = 0;
    let undated = 0;
    let future = 0;
    const normalizedBranch = String(selectedBranch || "").trim().toLocaleLowerCase();

    rows.forEach((row) => {
      if (normalizedBranch && String(row.branch || "").trim().toLocaleLowerCase() !== normalizedBranch) return;
      const businessDate = parseBusinessDate(row.entry_date);
      const quantity = normalizedQuantity(row.sold);
      if (!businessDate) {
        undated += 1;
        return;
      }
      if (businessDate > referenceDay) {
        future += 1;
        return;
      }
      if (range && !rangeContains(range, businessDate)) return;
      if (quantity === null) {
        invalid += 1;
        return;
      }
      total += quantity;
      count += 1;
    });

    return { total: Math.round(total * 100) / 100, count, invalid, undated, future };
  }

  function summarizeStock(rows, selectedBranch, referenceDay) {
    const normalizedBranch = String(selectedBranch || "").trim().toLocaleLowerCase();
    const latestByProduct = new Map();
    let undated = 0;
    let missingProduct = 0;
    let future = 0;

    rows.forEach((row) => {
      const branch = String(row.branch || "").trim();
      if (normalizedBranch && branch.toLocaleLowerCase() !== normalizedBranch) return;
      const product = String(row.product || "").trim();
      const businessDate = parseBusinessDate(row.entry_date);
      if (!businessDate) {
        undated += 1;
        return;
      }
      if (businessDate > referenceDay) {
        future += 1;
        return;
      }
      if (!branch || !product) {
        missingProduct += 1;
        return;
      }

      const key = branch.toLocaleLowerCase() + "\u0000" + product.toLocaleLowerCase();
      const current = latestByProduct.get(key);
      const timestamp = Date.parse(row.source_event_at || "") || 0;
      if (!current || businessDate > current.businessDate || (businessDate === current.businessDate && timestamp > current.timestamp)) {
        latestByProduct.set(key, { businessDate, timestamp, actualCount: row.actual_count, ambiguous: false });
      } else if (businessDate === current.businessDate && timestamp === current.timestamp && String(row.actual_count) !== String(current.actualCount)) {
        current.ambiguous = true;
      }
    });

    if (undated || missingProduct) return { error: "Some IMS stock records are missing a valid date, branch, or product; the current stock total may be incomplete." };
    if (!latestByProduct.size) {
      return { empty: true, message: future ? "Only future-dated stock records were found; no current snapshot is available." : "No physical stock counts have synced from IMS yet." };
    }

    let total = 0;
    for (const snapshot of latestByProduct.values()) {
      if (snapshot.ambiguous) return { error: "Some IMS stock records have equally recent but conflicting physical counts; the current total is unavailable until they are checked." };
      const quantity = normalizedQuantity(snapshot.actualCount);
      if (quantity === null) return { error: "The latest IMS physical count contains an invalid quantity; the stock total is unavailable." };
      total += quantity;
    }
    return { total: Math.round(total * 100) / 100, products: latestByProduct.size, future };
  }

  function summarizeTanks(rows, selectedBranch) {
    const normalizedBranch = String(selectedBranch || "").trim().toLocaleLowerCase();
    const scopedRows = rows.filter((row) => !normalizedBranch || String(row.branch || "").trim().toLocaleLowerCase() === normalizedBranch);
    if (!scopedRows.length) return { empty: true, message: normalizedBranch ? "No tank movement records have synced for this branch." : "No tank movement records have synced from IMS yet." };

    let released = 0;
    let returned = 0;
    for (const row of scopedRows) {
      const hasReleased = row.empties_released !== null && row.empties_released !== undefined;
      const hasReturned = row.empties_returned !== null && row.empties_returned !== undefined;
      if (!hasReleased && !hasReturned) return { error: "Some IMS tank movements are missing release and return quantities; the outstanding total may be incomplete." };
      const releaseCount = hasReleased ? normalizedQuantity(row.empties_released) : 0;
      const returnCount = hasReturned ? normalizedQuantity(row.empties_returned) : 0;
      if (releaseCount === null || returnCount === null) return { error: "An IMS tank movement has an invalid release or return quantity." };
      released += releaseCount;
      returned += returnCount;
    }

    if (returned > released) return { error: "IMS tank returns exceed recorded releases; check the source records before showing an outstanding total." };
    return { total: released - returned, released, returned };
  }

  function formatPeriod(range) {
    if (!range) return "All dates";
    const formatter = new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", year: "numeric" });
    const start = formatter.format(range.start);
    const end = formatter.format(range.end);
    return start === end ? start : start + " – " + end;
  }

  function statusTextForError(error, metric) {
    const message = String(error && error.message || "").toLowerCase();
    const code = String(error && error.code || "");
    const statusCode = Number(error && (error.status || error.statusCode) || 0);
    if (/supabase is not configured|could not load supabase/.test(message)) {
      return "The Apuya DSS data connection isn't configured. Ask the administrator to check the DSS setup.";
    }
    if (statusCode === 401 || code === "PGRST301" || /jwt expired|invalid jwt|session.*expired/.test(message)) {
      return "Your DSS session expired. Sign in again, then retry.";
    }
    if (statusCode === 403 || code === "42501" || /row-level security|permission denied|not authorized/.test(message)) {
      return "Your account can't read these synced IMS records. Ask the administrator to check your access.";
    }
    if (/ims_live_records|schema cache|does not exist|could not find|column/.test(message)) {
      return "The synced IMS data fields aren't available. Ask the administrator to check the DSS IMS mirror.";
    }
    if (/failed to fetch|network|offline|load failed/.test(message)) {
      return "Couldn't reach the DSS data service. Check your connection and retry.";
    }
    return "Couldn't load " + metric + " from synced IMS records. Retry, or ask the administrator to check the sync.";
  }

  async function fetchSourceRows(client, source) {
    const projection = source === INVENTORY_SOURCE
      ? "source_record_id,branch,source_event_at,product:record_data->>product,entry_date:record_data->>entry_date,sold:record_data->>sold,actual_count:record_data->>actual_count"
      : "source_record_id,branch,source_event_at,empties_released:record_data->>empties_released,empties_returned:record_data->>empties_returned";
    const rows = [];
    let from = 0;

    while (true) {
      const { data, error } = await client
        .from("ims_live_records")
        .select(projection)
        .eq("source_table", source)
        .eq("is_deleted", false)
        .order("source_record_id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) throw error;
      const page = Array.isArray(data) ? data : [];
      rows.push(...page);
      if (page.length < PAGE_SIZE) return uniqueLatestRows(rows, source);
      from += PAGE_SIZE;
    }
  }

  function initDashboardKpis() {
    const cards = new Map(Array.from(document.querySelectorAll("[data-kpi]")).map((card) => [card.dataset.kpi, card]));
    const salesCard = cards.get("items-sold");
    const stockCard = cards.get("stock-level");
    const tanksCard = cards.get("empties-out");
    const forecastCard = cards.get("forecast-demand");
    const branchSoldTableBody = document.getElementById("branchSoldTableBody");
    if (!salesCard || !stockCard || !tanksCard || !forecastCard) return;

    const dateSelect = document.getElementById("dateRange");
    let customRange = null;
    let filterSelection = null;
    let realtimeChannel = null;
    let refreshTimer = 0;
    let loading = false;
    let requestStarted = false;
    let refreshPending = false;
    let initialLoadStarted = false;
    let activeKpiFilterKey = null;

    function render(card, state, valueText, statusText, detailText, unit) {
      card.classList.toggle("is-loading", state === "loading");
      card.classList.toggle("is-error", state === "error");
      card.classList.toggle("is-empty", state === "empty");
      card.setAttribute("aria-busy", String(state === "loading"));
      const value = card.querySelector("[data-kpi-value]");
      const status = card.querySelector("[data-kpi-status]");
      const note = card.querySelector("[data-kpi-note]");
      const retry = card.querySelector("[data-kpi-retry]");
      const meter = card.querySelector("[data-kpi-meter]");
      value.textContent = valueText;
      value.setAttribute("aria-label", state === "ready" ? valueText + " " + unit : statusText);
      status.textContent = statusText;
      if (note) note.textContent = detailText;
      if (meter) {
        // Decorative availability strip: it fills only when the metric has valid source data.
        // It deliberately does not imply target attainment or a fabricated percentage.
        meter.style.setProperty("--kpi-meter-width", state === "ready" ? "100%" : "0%");
      }
      if (retry) {
        const canRetry = state === "error" || state === "empty";
        retry.hidden = !canRetry;
        retry.disabled = state === "loading";
        retry.textContent = state === "empty" ? "Recheck feed" : "Retry";
        card.classList.toggle("has-retry", canRetry);
      }
    }

    function latestEventLabel(rows, selectedBranch) {
      const branch = String(selectedBranch || "").trim().toLocaleLowerCase();
      const latest = rows.reduce((value, row) => {
        if (branch && String(row.branch || "").trim().toLocaleLowerCase() !== branch) return value;
        const time = Date.parse(row.source_event_at || "");
        return Number.isFinite(time) && time > value ? time : value;
      }, 0);
      return latest
        ? "Last IMS event " + new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" }).format(latest)
        : "No IMS event timestamp available";
    }

    function selectedFilters() {
      if (filterSelection) return filterSelection;
      if (window.ApuyaFilters && typeof window.ApuyaFilters.getSelected === "function") {
        try { return window.ApuyaFilters.getSelected() || {}; } catch (error) { /* Use the last valid filter snapshot. */ }
      }
      return {};
    }

    function kpiFilterKey(filters) {
      return [
        String(filters.branch || "").trim().toLocaleLowerCase(),
        String(filters.date || ""),
      ].join("\u0000");
    }

    function selectedRange(filters) {
      if (dateSelect && dateSelect.value === "custom-applied" && customRange) return buildDateRange("custom-applied", customRange);
      const dateValue = String(filters.date || "");
      if (dateValue === "custom") return null;
      return buildDateRange(dateValue || (filterSelection ? "" : dateSelect && dateSelect.value), customRange);
    }

    function showLoading() {
      const message = "Loading…";
      render(salesCard, "loading", "—", message, "Calculating the selected period from synced IMS sold quantities.", "items sold");
      render(stockCard, "loading", "—", message, "Summing the latest physical count for each IMS branch and product.", "units in stock");
      render(tanksCard, "loading", "—", message, "Calculating released empties minus returned empties from IMS.", "empty tanks outstanding");
      render(forecastCard, "loading", "—", message, "Fitting a seven-day linear regression to recent dated IMS sold quantities.", "items expected over the next seven days");
      showBranchSoldTableMessage("Loading sold quantities from IMS…", true);
    }

    function showBranchSoldTableMessage(message, isLoading) {
      if (!branchSoldTableBody) return;
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.className = "muted ta-center";
      cell.colSpan = 4;
      cell.textContent = message;
      row.appendChild(cell);
      branchSoldTableBody.replaceChildren(row);
      branchSoldTableBody.setAttribute("aria-busy", String(Boolean(isLoading)));
    }

    function renderBranchSoldTable(rows, filters, range, todayKey) {
      if (!branchSoldTableBody) return;
      const selectedBranch = normalizedBranchName(filters.branch);
      const totalsByBranch = new Map();
      let hasUndated = false;
      let hasInvalid = false;

      rows.forEach((row) => {
        const branch = String(row.branch || "").trim();
        const branchKey = normalizedBranchName(branch);
        if (selectedBranch && branchKey !== selectedBranch) return;

        const businessDate = parseBusinessDate(row.entry_date);
        if (!businessDate) {
          hasUndated = true;
          return;
        }
        if (businessDate > todayKey || (range && !rangeContains(range, businessDate))) return;

        const sold = normalizedQuantity(row.sold);
        if (!branchKey || sold === null) {
          hasInvalid = true;
          return;
        }
        const current = totalsByBranch.get(branchKey) || { branch: displayBranchName(branch), total: 0 };
        current.total += sold;
        totalsByBranch.set(branchKey, current);
      });

      if (hasUndated || hasInvalid) {
        const issue = hasUndated ? "invalid dates" : "invalid sold quantities or branch names";
        showBranchSoldTableMessage("Cannot compare branches: some matching IMS records have " + issue + ".");
        return;
      }

      const branches = Array.from(totalsByBranch.values())
        .sort((a, b) => b.total - a.total || a.branch.localeCompare(b.branch));
      if (!branches.length) {
        showBranchSoldTableMessage("No IMS sold quantities are available for this branch and date range.");
        return;
      }

      const totalSold = branches.reduce((sum, branch) => sum + branch.total, 0);
      const averageSold = totalSold / branches.length;
      const highestSold = branches[0].total;
      const fragment = document.createDocumentFragment();
      let rank = 0;
      let previousTotal = null;
      branches.forEach(({ branch, total }, index) => {
        const row = document.createElement("tr");
        row.dataset.filterItem = "";
        row.dataset.branch = normalizedBranchName(branch);

        const branchCell = document.createElement("td");
        branchCell.textContent = branch;
        const soldCell = document.createElement("td");
        soldCell.className = "strong";
        soldCell.textContent = numberFormat.format(total);
        if (previousTotal === null || total !== previousTotal) rank = index + 1;
        const rankCell = document.createElement("td");
        rankCell.className = "muted";
        rankCell.textContent = "#" + rank;

        let status = "Watch";
        let statusClass = "badge-orange";
        if (total <= 0) {
          status = "Action";
          statusClass = "badge-red";
        } else if (total === highestSold) {
          status = "Top";
          statusClass = "badge-green";
        } else if (total > averageSold) {
          status = "Good";
          statusClass = "badge-green";
        } else if (Math.abs(total - averageSold) < 0.000001) {
          status = "Fair";
          statusClass = "badge-orange";
        }
        const statusCell = document.createElement("td");
        statusCell.className = "ta-center";
        const badge = document.createElement("span");
        badge.className = "badge " + statusClass;
        badge.textContent = status;
        statusCell.appendChild(badge);

        row.append(branchCell, soldCell, rankCell, statusCell);
        fragment.appendChild(row);
        previousTotal = total;
      });

      branchSoldTableBody.replaceChildren(fragment);
      branchSoldTableBody.setAttribute("aria-busy", "false");
    }

    function renderSales(rows, filters, range, todayKey) {
      const current = summarizeSales(rows, range, filters.branch, todayKey);
      if (current.undated || current.invalid) {
        const message = current.undated
          ? "Some IMS entries have no valid date; this total may be incomplete. Check the source dates and retry."
          : "Some IMS entries have invalid sold quantities; this total may be incomplete. Check the source quantities and retry.";
        render(salesCard, "error", "—", "Check IMS data", message, "items sold");
        return;
      }
      if (!current.count) {
        const message = current.future
          ? "Only future-dated entries were found; no past sales total is available."
          : range ? "No IMS inventory entries are recorded for this period." : "No sold-quantity records are in the DSS mirror yet.";
        render(salesCard, "empty", "—", "No IMS records", message + " Recheck reloads DSS; it does not start an IMS sync.", "items sold");
        return;
      }

      let comparison = "All-time total";
      if (!range && current.future) comparison = "All-time total; future-dated entries excluded.";
      if (range) {
        const previous = summarizeSales(rows, previousDateRange(range), filters.branch, todayKey);
        if (previous.invalid || previous.undated) comparison = "Current period total; previous-period comparison is incomplete.";
        else if (!previous.count) comparison = "No previous-period records to compare.";
        else if (previous.total === 0) comparison = "Previous period recorded 0 items; percentage change isn't available.";
        else {
          const difference = current.total - previous.total;
          const change = (difference / previous.total) * 100;
          const direction = difference > 0 ? "↑ " : difference < 0 ? "↓ " : "";
          comparison = direction + percentFormat.format(Math.abs(change)) + "% vs previous period";
        }
      }
      const assignedBranch = window.Data.user && window.Data.user.branch;
      const scope = [filters.branch || assignedBranch || "All branches", range ? formatPeriod(range) : "All dates through today"].join(", ");
      render(salesCard, "ready", numberFormat.format(current.total), comparison, "Source: IMS inventory entries · " + scope + " · " + latestEventLabel(rows, filters.branch), current.total === 1 ? "item sold" : "items sold");
    }

    function renderStock(rows, filters, todayKey) {
      const result = summarizeStock(rows, filters.branch, todayKey);
      if (result.error) {
        render(stockCard, "error", "—", "Check IMS data", result.error, "units in stock");
      } else if (result.empty) {
        render(stockCard, "empty", "—", "No stock snapshot", result.message + " Recheck reloads DSS; it does not start an IMS sync.", "units in stock");
      } else {
        const branch = filters.branch || (window.Data.user && window.Data.user.branch) || "All branches";
        render(stockCard, "ready", numberFormat.format(result.total), "Current total", result.products + " branch/product snapshots · latest physical counts · " + branch + " · " + latestEventLabel(rows, filters.branch), result.total === 1 ? "unit in stock" : "units in stock");
      }
    }

    function renderTanks(rows, filters) {
      const result = summarizeTanks(rows, filters.branch);
      if (result.error) {
        render(tanksCard, "error", "—", "Check IMS data", result.error, "empty tanks outstanding");
      } else if (result.empty) {
        const message = result.message.replace("have synced from IMS yet", "are present in the DSS mirror yet").replace("have synced for this branch", "are present in the DSS mirror for this branch");
        render(tanksCard, "empty", "—", "No tank records", message + " Recheck reloads DSS; it does not start an IMS sync.", "empty tanks outstanding");
      } else {
        const branch = filters.branch || (window.Data.user && window.Data.user.branch) || "All branches";
        const outstanding = Math.round(result.total * 100) / 100;
        const unreturnedPercent = result.released > 0 ? Math.round((outstanding / result.released) * 100) : 0;
        const status = result.released > 0 ? unreturnedPercent + "% unreturned" : "No empties released";
        const detail = numberFormat.format(result.released) + " released · " + numberFormat.format(result.returned) + " returned · " + branch + " · " + latestEventLabel(rows, filters.branch);
        render(tanksCard, "ready", numberFormat.format(outstanding), status, detail, outstanding === 1 ? "empty tank outstanding" : "empty tanks outstanding");
      }
    }

    function renderForecast(rows, filters) {
      const forecast = window.Data.ims.forecastDemand(rows, { branch: filters.branch, now: new Date() });
      const branch = filters.branch || (window.Data.user && window.Data.user.branch) || "All branches";
      if (forecast.state === "invalid") {
        render(forecastCard, "error", "—", "Check IMS data", forecast.reason + " Forecast uses the latest 30 calendar days and is scoped to " + branch + ".", "items expected over the next seven days");
        return;
      }
      if (forecast.state === "insufficient") {
        render(forecastCard, "empty", "—", "Need more history", forecast.reason + " Forecast uses dated IMS sold quantities from the latest 30 days for " + branch + ".", "items expected over the next seven days");
        return;
      }

      const status = forecast.marginPercent === null
        ? (forecast.historyDays < 7 ? "Next 7 days · limited history" : "Next 7 days")
        : "Next 7 days (±" + forecast.marginPercent + "%)";
      const range = forecast.margin === null
        ? "A prediction range needs at least four dated history days."
        : forecast.marginPercent === null
          ? "Approximate 95% model range: ±" + numberFormat.format(forecast.margin) + " items. A percentage range isn't available when the forecast is zero."
          : "Approximate 95% model range: ±" + numberFormat.format(forecast.margin) + " items (±" + forecast.marginPercent + "%).";
      const detail = "Seven-day linear regression from " + forecast.historyDays + " daily IMS sold totals between " + forecast.startDate + " and " + forecast.endDate + " · " + branch + ". " + range;
      render(forecastCard, "ready", numberFormat.format(forecast.total), status, detail, "items expected over the next seven days");
    }

    async function refresh() {
      if (loading) {
        refreshPending = true;
        return;
      }
      loading = true;
      requestStarted = false;
      showLoading();
      try {
        await window.Data.ready;
        if (window.Data.mode !== "supabase" || !window.Data.client) throw new Error("Supabase is not configured for this Apuya DSS page.");
        if (window.Access && !window.Access.can("ims_sync")) {
          const denied = new Error("The current role does not have IMS Sync access.");
          denied.code = "42501";
          throw denied;
        }
        const filters = selectedFilters();
        const range = selectedRange(filters);
        const todayKey = dateKey(localDay(new Date()));
        connectRealtime(window.Data.client);
        requestStarted = true;

        const [inventoryResult, tankResult] = await Promise.allSettled([
          window.Data.ims.loadInventoryEntries(),
          fetchSourceRows(window.Data.client, TANK_SOURCE),
        ]);
        if (inventoryResult.status === "fulfilled") {
          const rows = inventoryResult.value;
          renderSales(rows, filters, range, todayKey);
          renderStock(rows, filters, todayKey);
          renderForecast(rows, filters);
          renderBranchSoldTable(rows, filters, range, todayKey);
        } else {
          const message = statusTextForError(inventoryResult.reason, "sales, stock and forecast");
          render(salesCard, "error", "—", "Data unavailable", message, "items sold");
          render(stockCard, "error", "—", "Data unavailable", message, "units in stock");
          render(forecastCard, "error", "—", "Data unavailable", message, "items expected over the next seven days");
          showBranchSoldTableMessage("Could not load branch sold quantities from IMS. " + message);
        }
        if (tankResult.status === "fulfilled") renderTanks(tankResult.value, filters);
        else render(tanksCard, "error", "—", "Data unavailable", statusTextForError(tankResult.reason, "tank movements"), "empty tanks outstanding");
      } catch (error) {
        console.warn("[APUYA Dashboard] Could not load live KPI records.", error);
        const message = statusTextForError(error, "dashboard metrics");
        render(salesCard, "error", "—", "Data unavailable", message, "items sold");
        render(stockCard, "error", "—", "Data unavailable", message, "units in stock");
        render(tanksCard, "error", "—", "Data unavailable", message, "empty tanks outstanding");
        render(forecastCard, "error", "—", "Data unavailable", message, "items expected over the next seven days");
        showBranchSoldTableMessage("Could not load branch sold quantities from IMS. " + message);
      } finally {
        loading = false;
        requestStarted = false;
        if (refreshPending) {
          refreshPending = false;
          scheduleRefresh();
        }
      }
    }

    function scheduleRefresh() {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        // Initial filter setup runs while the first query is waiting for Data.ready.
        // That query reads the newly applied filters, so a second fetch is unnecessary.
        if (loading && !requestStarted) return;
        void refresh();
      }, 120);
    }

    function connectRealtime(client) {
      if (realtimeChannel || typeof client.channel !== "function") return;
      try {
        realtimeChannel = client
          .channel(REALTIME_CHANNEL)
          .on("postgres_changes", { event: "*", schema: "public", table: "ims_live_records" }, (event) => {
            const affected = [event && event.new, event && event.old].some((row) => row && [INVENTORY_SOURCE, TANK_SOURCE].includes(row.source_table));
            if (affected) scheduleRefresh();
          })
          .subscribe((state) => {
            if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(state)) {
              console.warn("[APUYA Dashboard] IMS live updates are unavailable; manual refresh remains available.");
            }
          });
      } catch (error) {
        console.warn("[APUYA Dashboard] Could not subscribe to IMS live updates.", error);
      }
    }

    cards.forEach((card) => {
      const retry = card.querySelector("[data-kpi-retry]");
      if (retry) retry.addEventListener("click", () => { void refresh(); });
    });
    document.addEventListener("apuya:filters-applied", (event) => {
      const next = event.detail || {};
      const previousDate = filterSelection && filterSelection.date;
      filterSelection = { ...(filterSelection || {}), ...next };
      if (next.date === "custom" && previousDate) filterSelection.date = previousDate;
      const nextKey = kpiFilterKey(filterSelection);
      if (!initialLoadStarted) {
        initialLoadStarted = true;
        activeKpiFilterKey = nextKey;
        void refresh();
        return;
      }
      // The shared filter also emits events for each search keystroke. Search
      // does not affect these metrics, so only reload for branch/date changes.
      if (nextKey === activeKpiFilterKey) return;
      activeKpiFilterKey = nextKey;
      scheduleRefresh();
    });
    document.addEventListener("daterange:change", (event) => {
      if (event.detail && event.detail.start && event.detail.end) {
        customRange = { start: event.detail.start, end: event.detail.end };
        scheduleRefresh();
      }
    });
    if (dateSelect) {
      dateSelect.addEventListener("change", () => {
        if (dateSelect.value !== "custom" && dateSelect.value !== "custom-applied") customRange = null;
        if (dateSelect.value !== "custom") scheduleRefresh();
      });
    }

    window.addEventListener("pagehide", () => {
      const client = window.Data && window.Data.client;
      if (realtimeChannel && client && typeof client.removeChannel === "function") {
        Promise.resolve(client.removeChannel(realtimeChannel)).catch(() => {});
      }
    }, { once: true });
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (window.location.hash === "#alerts") {
      const section = document.getElementById("alerts");
      const panel = document.getElementById("alertsPanel");
      if (section) section.scrollIntoView({ block: "start" });
      if (panel) {
        panel.classList.add("is-flash");
        window.setTimeout(() => panel.classList.remove("is-flash"), 1800);
      }
    }
    initDashboardKpis();
  });
})();
