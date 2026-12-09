// APUYA: DSS - Reports & Management.
// IMS-powered report views read only the signed-in Apuya DSS mirror.

(function () {
  "use strict";

  const num = (n) => Number(n).toLocaleString("en-US");
  const RANGE_LABEL = { today: "Today", week: "This Week", month: "This Month", year: "This Year" };
  const MAX_CUSTOM_RANGE_DAYS = 365;
  const DAY_MS = 86400000;
  const TYPE_LABEL = {
    "items-sold": "Items Sold Summary",
    inventory: "Inventory Status",
    tanks: "Tank Assets",
    trips: "Trip & Logistics",
    forecast: "Demand Forecast (7 Days)",
  };
  let liveInventoryRows = [];
  let liveForecast = null;
  let liveDataError = null;
  let liveForecastError = null;
  let appliedCustomBounds = null;
  let overviewFilterState = { branch: "", date: "", search: "" };

  const EXPAND_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" /></svg>';
  const EXIT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5" /></svg>';

  function normalizedBranchKey(value) {
    if (window.ApuyaImsCatalog && typeof window.ApuyaImsCatalog.branchKey === "function") {
      return window.ApuyaImsCatalog.branchKey(value);
    }
    return String(value || "").trim().toLowerCase();
  }

  function formatProjectedDemand(value) {
    const amount = Number(value);
    return Number.isFinite(amount) ? num(Math.ceil(Math.max(0, amount))) : "Insufficient history";
  }

  function bindReportsFullscreenToggle(config) {
    const target = config && config.target;
    const button = config && config.button;
    if (!target || !button) return { handleClick: async () => {}, destroy: () => {} };

    const openLabel = config.openLabel || "Open in full screen";
    const exitLabel = config.exitLabel || "Exit full screen";
    const bodyClass = config.bodyClass || "reports-fullscreen-open";
    button.removeAttribute("title");

    const isFullscreen = () => document.fullscreenElement === target || target.classList.contains("is-fullscreen");

    const sync = () => {
      const active = isFullscreen();
      button.innerHTML = active ? EXIT_ICON : EXPAND_ICON;
      button.setAttribute("aria-label", active ? exitLabel : openLabel);
      button.setAttribute("aria-pressed", String(active));
      button.dataset.tooltip = active ? "Exit full screen" : "View full screen";
      button.removeAttribute("title");
      const anyFallback = Boolean(document.querySelector(".reports-fullscreen-card.is-fullscreen"));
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

  function localDateValue(date) {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  }

  function parseDateValue(value) {
    const parts = String(value || "").split("-").map(Number);
    if (parts.length !== 3 || parts.some((part) => !part)) return null;
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    return date.getFullYear() === parts[0] && date.getMonth() === parts[1] - 1 && date.getDate() === parts[2] ? date : null;
  }

  function shiftDateValue(value, offset) {
    const date = parseDateValue(value);
    if (!date) return "";
    date.setDate(date.getDate() + offset);
    return localDateValue(date);
  }

  function daysInclusive(start, end) {
    const from = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
    const to = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
    return Math.floor((to - from) / DAY_MS) + 1;
  }

  function validSoldQuantity(value) {
    if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
    if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
    const quantity = Number(value);
    return Number.isFinite(quantity) ? quantity : null;
  }

  function entryDateKey(row) {
    const match = String(row && row.entry_date || "").match(/^(\d{4}-\d{2}-\d{2})(?:$|T)/);
    if (!match || !parseDateValue(match[1])) return "";
    return match[1];
  }

  function periodBounds(range, customPeriod) {
    if (range === "custom" && customPeriod) return { start: customPeriod.start, end: customPeriod.end };
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (range === "today") return { start: localDateValue(start), end: localDateValue(start) };
    if (range === "week") start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    else if (range === "7d") start.setDate(start.getDate() - 6);
    else if (range === "30d") start.setDate(start.getDate() - 29);
    else if (range === "month") start.setDate(1);
    else if (range === "year") start.setMonth(0, 1);
    else return null;
    return { start: localDateValue(start), end: localDateValue(today) };
  }

  function selectedOverviewFilters() {
    const selected = window.ApuyaFilters?.getSelected?.() || {};
    const branch = selected.branch !== undefined ? String(selected.branch || "").trim() : overviewFilterState.branch;
    const dateEl = document.getElementById("dateRange");
    const range = selected.date !== undefined
      ? String(selected.date || "").trim()
      : (dateEl ? String(dateEl.value || "").trim() : overviewFilterState.date || "");
    const searchEl = document.getElementById("pageSearch");
    const search = searchEl ? String(searchEl.value || "").trim().toLowerCase() : overviewFilterState.search;
    const bounds = range === "custom-applied" ? appliedCustomBounds : periodBounds(range);
    overviewFilterState = { branch, date: range, search };
    return { branch, date: range, bounds, search };
  }

  function resolveForecastHorizon(range, bounds) {
    const key = String(range || "").trim();
    if (key === "today") {
      return { days: 1, heading: "Demand Forecast", colLabel: "Projected (1d)", dateLabel: "Today" };
    }
    if (key === "week") {
      return { days: 7, heading: "Demand Forecast", colLabel: "Projected (7d)", dateLabel: "This Week" };
    }
    if (key === "7d") {
      return { days: 7, heading: "Demand Forecast", colLabel: "Projected (7d)", dateLabel: "Last 7 days" };
    }
    if (key === "30d") {
      return { days: 30, heading: "Demand Forecast", colLabel: "Projected (30d)", dateLabel: "Last 30 days" };
    }
    if (key === "month") {
      const start = bounds && parseDateValue(bounds.start);
      const end = bounds && parseDateValue(bounds.end);
      const days = start && end ? Math.max(1, daysInclusive(start, end)) : 30;
      return { days, heading: "Demand Forecast", colLabel: "Projected (" + days + "d)", dateLabel: "This month" };
    }
    if (key === "year") {
      return { days: 365, heading: "Demand Forecast", colLabel: "Projected (365d)", dateLabel: "This Year" };
    }
    if (key === "custom-applied" && bounds && bounds.start && bounds.end) {
      const start = parseDateValue(bounds.start);
      const end = parseDateValue(bounds.end);
      const days = start && end ? Math.max(1, daysInclusive(start, end)) : 7;
      const dateLabel = bounds.start === bounds.end
        ? formatShortDateValue(bounds.start)
        : formatShortDateValue(bounds.start) + " – " + formatShortDateValue(bounds.end);
      return {
        days,
        heading: "Demand Forecast",
        colLabel: "Projected (" + days + "d)",
        dateLabel,
      };
    }
    return { days: 7, heading: "Demand Forecast", colLabel: "Projected (7d)", dateLabel: "" };
  }

  function projectDemandForHorizon(item, days) {
    if (!item || item.forecastDemand7 == null || !Number.isFinite(Number(item.forecastDemand7))) return null;
    const targetDays = Math.max(1, Math.round(Number(days) || 7));
    if (targetDays === 7) return Number(item.forecastDemand7);
    if (targetDays < 7 && Array.isArray(item.forecastDaily) && item.forecastDaily.length >= targetDays) {
      let sum = 0;
      for (let i = 0; i < targetDays; i += 1) {
        const val = Number(item.forecastDaily[i]);
        if (!Number.isFinite(val)) return (Number(item.forecastDemand7) / 7) * targetDays;
        sum += Math.max(0, val);
      }
      return sum;
    }
    return (Number(item.forecastDemand7) / 7) * targetDays;
  }

  function formatDepletionForHorizon(item, days, projected) {
    const base = item && item.depletionDate ? String(item.depletionDate) : "Unavailable";
    if (days === 7 || base !== "Beyond 7 days") return base;
    const stock = Number(item && item.currentStock);
    if (Number.isFinite(stock) && stock > 0 && projected != null && projected > 0) {
      const dailyRate = projected / days;
      const estDays = Math.ceil(stock / dailyRate);
      if (estDays <= days) {
        const dateKey = shiftDateValue(localDateValue(new Date()), estDays);
        const date = parseDateValue(dateKey);
        if (date) return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      }
    }
    return "Beyond " + days + (days === 1 ? " day" : " days");
  }

  function updateOverviewFilterIndicators(filters, horizonOverride) {
    const active = filters || selectedOverviewFilters();
    const horizon = horizonOverride || resolveForecastHorizon(active.date, active.bounds);
    const titleEl = document.getElementById("forecastTitle");
    const colEl = document.getElementById("forecastProjectedCol");
    if (titleEl) titleEl.textContent = horizon.heading;
    if (colEl) colEl.textContent = horizon.colLabel;

    const parts = [];
    if (horizon.dateLabel) parts.push(horizon.dateLabel);
    if (active.branch) parts.push(active.branch);
    if (active.search) parts.push('"' + active.search + '"');
    const text = parts.length ? "Filtered: " + parts.join(" · ") : "";

    ["forecastFilterBadge", "branchFilterBadge"].forEach((id) => {
      const badge = document.getElementById(id);
      if (!badge) return;
      badge.textContent = text;
      badge.hidden = !text;
    });
  }

  function filterSoldRows(rows, bounds, branch) {
    const selectedBranchKey = normalizedBranchKey(branch);
    const today = localDateValue(new Date());
    return rows.filter((row) => {
      const name = String(row.branch || "").trim();
      const day = entryDateKey(row);
      const quantity = validSoldQuantity(row.sold);
      if (!name || !day || day > today || quantity === null) return false;
      if (selectedBranchKey && normalizedBranchKey(name) !== selectedBranchKey) return false;
      return !bounds || (day >= bounds.start && day <= bounds.end);
    });
  }

  function formatDateValue(value) {
    const date = parseDateValue(value);
    return date ? date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
  }

  function formatShortDateValue(value) {
    const date = parseDateValue(value);
    return date
      ? String(date.getMonth() + 1).padStart(2, "0") + "/" + String(date.getDate()).padStart(2, "0") + "/" + String(date.getFullYear()).slice(-2)
      : "";
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function stockStatus(r) {
    if (r.remaining < r.safety * 0.5) return "Critical";
    if (r.remaining < r.safety) return "Watch";
    return "Good";
  }

  function inventoryVariance(r) {
    if (r.physicalCount == null || r.physicalCount === "") return "Not counted";
    const amount = Number(r.physicalCount) - Number(r.remaining);
    if (amount < 0) return "Shortage −" + num(Math.abs(amount));
    if (amount > 0) return "Overage +" + num(amount);
    return "Matched 0";
  }

  function buildInventoryReportRows(manualRecords, imsEntries, branch) {
    const all = !branch || branch === "All Branch";
    const branchKey = normalizedBranchKey(branch);

    if (Array.isArray(manualRecords) && manualRecords.length > 0) {
      const filtered = manualRecords.filter((r) => all || normalizedBranchKey(r.branch) === branchKey);
      return {
        source: "manual",
        rows: filtered.map((r) => [
          r.product,
          r.branch,
          r.batchNumber || "--",
          num(r.beginning),
          num(r.additional),
          num(r.remaining),
          r.physicalCount == null ? "--" : num(r.physicalCount),
          inventoryVariance(r),
          num(r.safety),
          stockStatus(r),
        ]),
      };
    }

    if (!Array.isArray(imsEntries) || imsEntries.length === 0) {
      return { source: "manual", rows: [] };
    }

    const catalog = window.ApuyaImsCatalog;
    const latest = new Map();
    imsEntries.forEach((entry) => {
      const branchName = String(entry && entry.branch || "").trim();
      const rawProduct = String(entry && entry.product || "").trim();
      const physical = Number(entry && entry.actual_count);
      if (!branchName || !rawProduct || !Number.isFinite(physical) || physical < 0) return;
      if (!all && normalizedBranchKey(branchName) !== branchKey) return;
      const product = catalog?.productLabel ? (catalog.productLabel(rawProduct) || rawProduct) : rawProduct;
      const key = normalizedBranchKey(branchName) + "\u0000" + product.toUpperCase();
      const day = String(entry.entry_date || "").slice(0, 10);
      const eventAt = String(entry.source_event_at || "");
      const prev = latest.get(key);
      if (!prev || day > prev.day || (day === prev.day && eventAt >= prev.eventAt)) {
        const threshold = Number(entry.safety_threshold);
        const safety = Number.isFinite(threshold) && threshold > 0 ? threshold : 50;
        const beginning = Number(entry.beginning_stock);
        const added = Number(entry.added_stock);
        const refill = Number(entry.refill_stock);
        const fullIn = Number(entry.full_in);
        const fullOut = Number(entry.full_out);
        const sold = Number(entry.sold);
        const defective = Number(entry.defective);
        const hasMovements = [entry.full_in, entry.full_out, entry.sold, entry.defective]
          .some((v) => v != null && v !== "" && Number.isFinite(Number(v)));
        const beginSafe = Number.isFinite(beginning) && beginning >= 0 ? beginning : 0;
        const addedSafe = Number.isFinite(added) && added >= 0 ? added : 0;
        const refillSafe = Number.isFinite(refill) && refill >= 0 ? refill : 0;
        const remaining = hasMovements
          ? Math.max(0, Math.round((
            beginSafe + addedSafe + refillSafe
            + (Number.isFinite(fullIn) && fullIn >= 0 ? fullIn : 0)
            - (Number.isFinite(fullOut) && fullOut >= 0 ? fullOut : 0)
            - (Number.isFinite(sold) && sold >= 0 ? sold : 0)
            - (Number.isFinite(defective) && defective >= 0 ? defective : 0)
          ) * 100) / 100)
          : physical;
        const rawBatch = String(entry.batch_number || "").trim();
        const batchNumber = rawBatch || (day ? "IMS-" + day.replace(/-/g, "") : "--");
        latest.set(key, {
          product,
          branch: branchName,
          batchNumber,
          beginning: beginSafe,
          additional: addedSafe + refillSafe,
          remaining,
          physicalCount: physical,
          safety,
          day,
          eventAt,
        });
      }
    });

    const sorted = Array.from(latest.values()).sort((a, b) => a.branch.localeCompare(b.branch) || a.product.localeCompare(b.product));
    return {
      source: "ims",
      rows: sorted.map((r) => [
        r.product,
        r.branch,
        r.batchNumber,
        num(r.beginning),
        num(r.additional),
        num(r.remaining),
        num(r.physicalCount),
        inventoryVariance(r),
        num(r.safety),
        stockStatus(r),
      ]),
    };
  }

  /* ---------------- live IMS summaries ---------------- */
  function setTableMessage(body, columns, message) {
    const row = el("tr");
    const cell = el("td", "muted ta-center", message);
    cell.colSpan = columns;
    row.appendChild(cell);
    body.replaceChildren(row);
  }

  function applyReportsSearchFilter(query) {
    const q = query !== undefined
      ? String(query || "").trim().toLowerCase()
      : String(document.getElementById("pageSearch")?.value || overviewFilterState.search || "").trim().toLowerCase();
    overviewFilterState.search = q;

    [
      { bodyId: "forecastBody", emptyId: "reportForecastEmpty" },
      { bodyId: "branchBody", emptyId: "reportBranchEmpty" },
    ].forEach(({ bodyId, emptyId }) => {
      const body = document.getElementById(bodyId);
      const empty = document.getElementById(emptyId);
      if (!body) return;
      const items = Array.from(body.querySelectorAll("tr[data-filter-item]"));
      let visible = 0;
      items.forEach((row) => {
        const match = !q || row.textContent.toLowerCase().includes(q);
        row.hidden = !match;
        if (match) visible += 1;
      });
      if (empty) empty.hidden = !items.length || visible > 0 || !q;
    });
    updateOverviewFilterIndicators({
      branch: overviewFilterState.branch,
      date: overviewFilterState.date,
      bounds: overviewFilterState.date === "custom-applied" ? appliedCustomBounds : periodBounds(overviewFilterState.date),
      search: q,
    });
  }

  function renderForecastTable(forecast, error, branch, horizon) {
    const activeHorizon = horizon || resolveForecastHorizon("", null);
    const body = document.getElementById("forecastBody");
    const empty = document.getElementById("reportForecastEmpty");
    if (error) {
      if (window.Portal && typeof window.Portal.finishTableLoad === "function") window.Portal.finishTableLoad(body);
      setTableMessage(body, 6, "Demand forecast is unavailable. Check the IMS mirror connection and refresh.");
      if (empty) empty.hidden = true;
      return;
    }
    if (!forecast) {
      if (window.Portal && typeof window.Portal.beginTableLoad === "function") {
        window.Portal.beginTableLoad(body, 6, "Loading live IMS demand projections…", { rows: 5 });
      } else {
        setTableMessage(body, 6, "Loading live IMS demand projections…");
      }
      if (empty) empty.hidden = true;
      return;
    }
    const selectedBranchKey = normalizedBranchKey(branch);
    const rows = (forecast.rows || []).filter((row) => !selectedBranchKey || normalizedBranchKey(row.branch) === selectedBranchKey);
    if (!rows.length) {
      if (window.Portal && typeof window.Portal.finishTableLoad === "function") window.Portal.finishTableLoad(body);
      setTableMessage(body, 6, "No IMS sold-quantity history is available for this branch yet.");
      if (empty) empty.hidden = true;
      return;
    }
    const fragment = document.createDocumentFragment();
    rows.forEach((item) => {
      const row = el("tr");
      row.dataset.filterItem = "";
      row.dataset.branch = normalizedBranchKey(item.branch);
      const currentStock = item.currentStock == null ? "Unavailable" : num(item.currentStock);
      const projectedValue = projectDemandForHorizon(item, activeHorizon.days);
      const projected = projectedValue == null ? "Insufficient history" : formatProjectedDemand(projectedValue);
      const depletion = formatDepletionForHorizon(item, activeHorizon.days, projectedValue);
      [
        el("td", null, item.branch),
        el("td", null, item.product),
        el("td", null, currentStock),
        el("td", null, projected),
        el("td", null, depletion),
        el("td", item.status?.tone === "red" ? "tone-red" : item.status?.tone === "orange" ? "tone-orange" : "tone-green", item.status?.label || "Unavailable"),
      ].forEach((cell) => row.appendChild(cell));
      fragment.appendChild(row);
    });
    body.replaceChildren(fragment);
    if (window.Portal && typeof window.Portal.finishTableLoad === "function") window.Portal.finishTableLoad(body);
    applyReportsSearchFilter();
  }

  function renderBranchTable(rows, bounds, branch, error) {
    const body = document.getElementById("branchBody");
    const empty = document.getElementById("reportBranchEmpty");
    const filteredRows = filterSoldRows(rows, bounds, branch);
    if (!filteredRows.length) {
      if (window.Portal && typeof window.Portal.finishTableLoad === "function") window.Portal.finishTableLoad(body);
      setTableMessage(body, 4, error
        ? "Items sold are unavailable. Check the IMS mirror connection and refresh."
        : "No dated IMS sold quantities are recorded for this selection.");
      if (empty) empty.hidden = true;
      return;
    }

    const grouped = new Map();
    filteredRows.forEach((item) => {
      const name = String(item.branch).trim();
      const key = normalizedBranchKey(name);
      if (!grouped.has(key)) grouped.set(key, { branch: name, sold: 0, products: new Set() });
      const group = grouped.get(key);
      group.sold += validSoldQuantity(item.sold);
      if (item.product) group.products.add(String(item.product).trim());
    });

    const sorted = Array.from(grouped.values()).sort((a, b) => b.sold - a.sold || a.branch.localeCompare(b.branch));
    const fragment = document.createDocumentFragment();
    sorted.forEach((item, index) => {
      const row = el("tr");
      row.dataset.filterItem = "";
      row.dataset.branch = normalizedBranchKey(item.branch);
      [
        el("td", null, item.branch),
        el("td", "strong", num(item.sold)),
        el("td", null, num(item.products.size)),
        el("td", "strong", "#" + (index + 1)),
      ].forEach((cell) => row.appendChild(cell));
      fragment.appendChild(row);
    });
    body.replaceChildren(fragment);
    if (window.Portal && typeof window.Portal.finishTableLoad === "function") window.Portal.finishTableLoad(body);
    applyReportsSearchFilter();
  }

  /* ---------------- report builders ---------------- */
  async function build(type, range, branch, customPeriod) {
    const all = branch === "All Branch";
    const branchKey = normalizedBranchKey(branch);
    const matchesPlace = (name) => normalizedBranchKey(name) === branchKey || String(name).toLowerCase().includes(branch.toLowerCase());

    if (type === "items-sold") {
      if (liveDataError) throw liveDataError;
      const bounds = periodBounds(range, customPeriod);
      const rows = filterSoldRows(liveInventoryRows, bounds, all ? "" : branch);
      const grouped = new Map();
      rows.forEach((record) => {
        const key = normalizedBranchKey(record.branch);
        if (!grouped.has(key)) grouped.set(key, { branch: String(record.branch).trim(), sold: 0, products: new Set() });
        const group = grouped.get(key);
        group.sold += validSoldQuantity(record.sold);
        if (record.product) group.products.add(String(record.product).trim());
      });
      const summary = Array.from(grouped.values()).sort((a, b) => b.sold - a.sold || a.branch.localeCompare(b.branch));
      const total = summary.reduce((sum, row) => sum + row.sold, 0);
      return {
        columns: ["Rank", "Branch", "Items Sold", "Product Types", "Share of Total"],
        rows: summary
          .map((row, index) => ["#" + (index + 1), row.branch, num(row.sold), num(row.products.size), total ? (row.sold / total * 100).toFixed(1) + "%" : "0%"])
          .concat(summary.length ? [["", "Total", num(total), "", total > 0 ? "100%" : "0%"]] : []),
        note: "Source: sold quantities in synced Apuya DSS ims_live_records inventory entries. Values are unit quantities; no currency amounts are calculated. Records are grouped by branch for the selected dates.",
        usesRange: true,
      };
    }

    if (type === "forecast") {
      if (!Data.demandForecast?.list) throw new Error("The live IMS demand forecast is unavailable in this build.");
      const forecast = await Data.demandForecast.list();
      const rows = (forecast.rows || []).filter((row) => all || normalizedBranchKey(row.branch) === branchKey);
      return {
        columns: ["Branch", "Product", "Current Stock", "Projected (7d)", "Est. Depletion", "Data Status"],
        rows: rows.map((row) => [
          row.branch,
          row.product,
          row.currentStock == null ? "Unavailable" : num(row.currentStock),
          row.forecastDemand7 == null ? "Insufficient history" : formatProjectedDemand(row.forecastDemand7),
          row.depletionDate || "Unavailable",
          row.status?.label || "Unavailable",
        ]),
        note: "Calculated from dated sold quantities in the latest 30 days of the Apuya DSS IMS mirror. The report shows a next-seven-day projection, not historical forecast accuracy; the selected report date range does not change the model window.",
        usesRange: false,
        rangeLabelOverride: "Forecast basis: latest 30 days · horizon: next 7 days",
      };
    }

    if (type === "inventory") {
      const manualData = await Data.inventory.list();
      let imsSource = liveInventoryRows;
      if ((!Array.isArray(manualData) || manualData.length === 0) && (!imsSource || imsSource.length === 0) && Data.mode === "supabase" && Data.ims?.loadInventoryEntries) {
        try {
          const loaded = await Data.ims.loadInventoryEntries();
          if (Array.isArray(loaded)) {
            liveInventoryRows = loaded;
            imsSource = loaded;
          }
        } catch (_) {
          /* fall through to empty snapshot */
        }
      }
      const built = buildInventoryReportRows(manualData, imsSource, branch);
      return {
        columns: ["Product", "Branch", "Batch #", "Beginning", "Additional", "Remaining (IMS)", "Physical Count", "Variance", "Safety Level", "Status"],
        rows: built.rows,
        note: built.source === "ims"
          ? "Source: latest synced IMS inventory snapshot per branch and product. Batch # uses the IMS entry date code when no manual Inventory Checker batch is saved; Variance compares Physical Count against Remaining (IMS). This is a current snapshot, so the date range does not change it."
          : "Uses the inventory records and variance process from Inventory & Tank Monitoring. Variance is physical count minus Remaining (IMS); records without a physical count are marked Not counted. This is a current snapshot, so the date range does not change it.",
      };
    }

    if (type === "tanks") {
      const labels = { full: "Full", empty: "Empty", defective: "Defective" };
      const data = (await Data.tanks.list()).filter((t) => all || normalizedBranchKey(t.location) === branchKey);
      return {
        columns: ["Tank ID", "Size", "Status", "Location", "Last Updated"],
        rows: data.map((t) => [t.id, t.size, labels[t.status] || t.status || "--", t.location, new Date(t.updated).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })]),
        note: "Current tank snapshot. The date range does not change this report.",
      };
    }

    // trips
    const st = Fleet.TRIP_STATUS;
    const data = (await Data.trips.list()).filter((t) => all || matchesPlace(t.from) || matchesPlace(t.to));
    return {
      columns: ["Trip #", "Driver", "Vehicle", "Plate", "Route", "Full Goods", "Empties Returned", "Status", "Approval"],
      rows: data.map((t) => [
        t.id,
        t.driver,
        Fleet.vehicleLabel(t),
        t.plate,
        t.from + " \u2192 " + t.to,
        num(t.full),
        t.empties == null ? "--" : num(t.empties),
        st[t.status]?.label || t.status || "--",
        t.approved ? "Approved" : "Pending",
      ]),
      note: "Current trip list. The date range does not change this report.",
    };
  }

  /* ---------------- rendering + export ---------------- */
  let current = null; // last generated report

  function who() {
    return window.Data && Data.user ? Data.user.name : "";
  }

  function renderDoc(rep) {
    const doc = document.getElementById("reportDoc");
    doc.replaceChildren();

    doc.appendChild(el("div", "report-brand", "APUYA: DSS"));
    doc.appendChild(el("h3", null, rep.title));

    const meta = el("div", "report-meta");
    const add = (k, v) => {
      const s = el("span");
      s.appendChild(el("strong", null, k + ": "));
      s.appendChild(document.createTextNode(v));
      meta.appendChild(s);
    };
    add("Selected dates", rep.rangeLabel);
    add("Branch", rep.ignoresBranch ? "All Branch" : rep.branch);
    add(rep.isGenerated ? "Generated" : "Preview", rep.generated || "Ready to generate");
    if (rep.by) add("Prepared by", rep.by);
    doc.appendChild(meta);

    const wrap = el("div", "table-wrap");
    const table = el("table", "data-table compact");
    const thead = el("thead");
    const hr = el("tr");
    rep.columns.forEach((c) => {
      const th = el("th", null, c);
      th.scope = "col";
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    const tbody = el("tbody");
    if (rep.rows.length === 0) {
      const tr = el("tr");
      const c = el("td", "muted ta-center", "No records for these options.");
      c.colSpan = rep.columns.length;
      tr.appendChild(c);
      tbody.appendChild(tr);
    }
    rep.rows.forEach((row) => {
      const tr = el("tr");
      row.forEach((cell, i) => tr.appendChild(el("td", i === 0 ? "strong" : "", cell)));
      tbody.appendChild(tr);
    });
    table.append(thead, tbody);
    wrap.appendChild(table);
    doc.appendChild(wrap);
    doc.appendChild(el("p", "report-note", rep.note + " " + rep.rows.length + (rep.rows.length === 1 ? " row." : " rows.")));

    document.getElementById("reportEmpty").hidden = true;
    doc.hidden = false;
  }

  function fileName(ext) {
    const d = new Date();
    const stamp = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    return "apuya-" + current.type + "-report-" + stamp + "." + ext;
  }

  function saveBlob(content, mime, name) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function csvCell(v) {
    const s = String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function exportCurrent() {
    if (!current || !current.isGenerated) throw new Error("Generate the report before exporting it.");
    const rep = current;
    const fmt = document.getElementById("rpFormat").value;
    if (!fmt) throw new Error("Choose an export format first.");
    Data.log("Exported " + rep.title + " as " + fmt.toUpperCase());

    if (fmt === "csv") {
      const lines = [
        ["APUYA: DSS - " + rep.title],
        ["Selected dates", rep.rangeLabel],
        ["Branch", rep.ignoresBranch ? "All Branch" : rep.branch],
        ["Generated", rep.generated],
        [],
        rep.columns,
      ].concat(rep.rows);
      const text = lines.map((l) => l.map(csvCell).join(",")).join("\r\n");
      saveBlob("\uFEFF" + text, "text/csv;charset=utf-8", fileName("csv"));
    } else if (fmt === "xls") {
      const head = "<tr>" + rep.columns.map((c) => "<th style=\"background:#2db8af;color:#fff\">" + esc(c) + "</th>").join("") + "</tr>";
      const body = rep.rows.map((r) => "<tr>" + r.map((c) => "<td>" + esc(c) + "</td>").join("") + "</tr>").join("");
      const html =
        "<html><head><meta charset=\"utf-8\"></head><body>" +
        "<h3>APUYA: DSS - " + esc(rep.title) + "</h3>" +
        "<p>Selected dates: " + esc(rep.rangeLabel) + " | Branch: " + esc(rep.ignoresBranch ? "All Branch" : rep.branch) + " | Generated: " + esc(rep.generated) + "</p>" +
        "<p>" + esc(rep.note) + "</p><table border=\"1\">" + head + body + "</table></body></html>";
      saveBlob(html, "application/vnd.ms-excel", fileName("xls"));
    } else {
      const JsPdfCtor = window.jspdf && window.jspdf.jsPDF;
      if (typeof JsPdfCtor !== "function") {
        throw new Error("PDF generator is still loading or unavailable. Refresh and try again.");
      }
      const landscape = rep.columns.length > 6;
      const doc = new JsPdfCtor({ orientation: landscape ? "landscape" : "portrait", unit: "pt", format: "a4" });
      const pageWidth = doc.internal.pageSize.getWidth();
      const margin = 36;

      doc.setFillColor(0, 127, 121);
      doc.rect(0, 0, pageWidth, 54, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(15);
      doc.text("APUYA: DSS - " + String(rep.title || "Report"), margin, 34);

      doc.setTextColor(31, 51, 50);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      const metaLine = "Selected dates: " + rep.rangeLabel + "   |   Branch: " + (rep.ignoresBranch ? "All Branch" : rep.branch) + "   |   Generated: " + rep.generated;
      const metaWrapped = doc.splitTextToSize(metaLine, pageWidth - margin * 2);
      doc.text(metaWrapped, margin, 74);

      let startY = 74 + metaWrapped.length * 13 + 4;
      if (rep.note) {
        doc.setTextColor(92, 114, 112);
        doc.setFontSize(8.5);
        const noteWrapped = doc.splitTextToSize(rep.note + " (" + rep.rows.length + " rows)", pageWidth - margin * 2);
        doc.text(noteWrapped, margin, startY);
        startY += noteWrapped.length * 11 + 8;
      }

      if (typeof doc.autoTable === "function") {
        doc.autoTable({
          head: [rep.columns],
          body: rep.rows.map((r) => r.map((c) => (c == null ? "" : String(c)))),
          startY,
          margin: { left: margin, right: margin, bottom: 32 },
          styles: { fontSize: landscape ? 8 : 9, cellPadding: 5, textColor: [24, 42, 41], lineColor: [216, 232, 230], lineWidth: 0.4 },
          headStyles: { fillColor: [45, 184, 175], textColor: [255, 255, 255], fontStyle: "bold" },
          alternateRowStyles: { fillColor: [244, 251, 250] },
          didDrawPage: (data) => {
            const pageCount = doc.internal.getNumberOfPages();
            doc.setFontSize(8);
            doc.setTextColor(120, 140, 138);
            doc.text("Page " + data.pageNumber + " of " + pageCount, pageWidth - margin, doc.internal.pageSize.getHeight() - 14, { align: "right" });
          },
        });
      }

      doc.save(fileName("pdf"));
    }
  }

  /* ---------------- boot ---------------- */
  document.addEventListener("DOMContentLoaded", async () => {
    renderForecastTable(null, null, "");
    const branchBodyEl = document.getElementById("branchBody");
    if (window.Portal && typeof window.Portal.beginTableLoad === "function") {
      window.Portal.beginTableLoad(branchBodyEl, 4, "Loading sold quantities from IMS…", { rows: 5 });
    } else {
      setTableMessage(branchBodyEl, 4, "Loading sold quantities from IMS…");
    }

    const branchSel = document.getElementById("rpBranch");

    function createBranchPicker(select) {
      const field = select.closest(".fm-field");
      const picker = el("div", "reports-branch-picker");
      const trigger = el("button", "reports-branch-trigger", "Select branch");
      trigger.type = "button";
      trigger.setAttribute("aria-expanded", "false");
      trigger.setAttribute("aria-controls", "rpBranchOptions");

      const panel = el("div", "reports-branch-panel");
      panel.id = "rpBranchOptions";
      panel.hidden = true;
      const options = el("div", "reports-branch-options");
      options.setAttribute("role", "group");
      options.setAttribute("aria-label", "Branch options");
      const footer = el("div", "reports-branch-pagination");
      const back = el("button", "reports-branch-page", "Back");
      const next = el("button", "reports-branch-page", "Next");
      back.type = next.type = "button";
      const counter = el("span", "reports-branch-page-count");
      counter.setAttribute("aria-live", "polite");
      footer.append(back, counter, next);
      panel.append(options, footer);
      select.hidden = true;
      field.insertBefore(picker, select);
      picker.append(trigger, select, panel);

      const pageSize = 6;
      let page = 0;
      let openEvents = null;

      function syncTrigger() {
        const selected = select.selectedOptions[0]?.textContent || "Select branch";
        trigger.textContent = selected;
        trigger.setAttribute("aria-label", "Branch: " + selected);
      }

      function close(restoreFocus = false) {
        if (panel.hidden) return false;
        openEvents?.abort();
        openEvents = null;
        panel.hidden = true;
        panel.classList.remove("opens-up");
        panel.style.removeProperty("--reports-branch-room");
        picker.classList.remove("is-open");
        trigger.setAttribute("aria-expanded", "false");
        if (restoreFocus) trigger.focus({ preventScroll: true });
        return true;
      }

      function render() {
        const choices = [...select.options].filter((option) => option.value && !option.disabled);
        const total = Math.max(1, Math.ceil(choices.length / pageSize));
        page = Math.min(page, total - 1);
        const start = page * pageSize;
        options.replaceChildren(...choices.slice(start, start + pageSize).map((option) => {
          const button = el("button", "reports-branch-option", option.textContent);
          button.type = "button";
          button.setAttribute("aria-pressed", String(option.value === select.value));
          button.addEventListener("click", () => {
            select.value = option.value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
            close(true);
          });
          return button;
        }));
        back.setAttribute("aria-disabled", String(page === 0));
        next.setAttribute("aria-disabled", String(page === total - 1));
        counter.textContent = "Page " + (page + 1) + " of " + total;
      }

      function updatePosition() {
        const rect = trigger.getBoundingClientRect();
        const headerBottom = document.querySelector(".topbar")?.getBoundingClientRect().bottom || 0;
        const above = Math.max(0, rect.top - Math.max(8, headerBottom + 8));
        const below = Math.max(0, window.innerHeight - rect.bottom - 8);
        const opensUp = below < 190 && above > below;
        const available = opensUp ? above : below;
        panel.classList.toggle("opens-up", opensUp);
        panel.style.setProperty("--reports-branch-room", Math.max(0, Math.min(240, available - 6)) + "px");
      }

      function open() {
        openEvents = new AbortController();
        const { signal } = openEvents;
        document.addEventListener("pointerdown", (event) => {
          if (!picker.contains(event.target)) close();
        }, { signal });
        document.addEventListener("focusin", (event) => {
          if (!picker.contains(event.target)) close();
        }, { signal });
        document.addEventListener("keydown", (event) => {
          if (event.key === "Escape" && close(true)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }, { signal });
        window.addEventListener("resize", updatePosition, { passive: true, signal });
        window.addEventListener("scroll", () => close(), { capture: true, passive: true, signal });
        render();
        panel.hidden = false;
        picker.classList.add("is-open");
        trigger.setAttribute("aria-expanded", "true");
        updatePosition();
      }

      back.addEventListener("click", () => {
        if (page > 0) {
          page -= 1;
          render();
        }
      });
      next.addEventListener("click", () => {
        const total = Math.ceil([...select.options].filter((option) => option.value && !option.disabled).length / pageSize);
        if (page + 1 < total) {
          page += 1;
          render();
        }
      });
      trigger.addEventListener("click", () => {
        if (!close()) open();
      });
      select.addEventListener("change", () => {
        syncTrigger();
        render();
      });
      picker.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown" && event.target === trigger) {
          event.preventDefault();
          if (panel.hidden) open();
          options.querySelector("button")?.focus();
        }
      });

      syncTrigger();
      render();
      return { render, syncTrigger };
    }

    const branchPicker = createBranchPicker(branchSel);

    const typeSel = document.getElementById("rpType");
    const rangeSel = document.getElementById("rpRange");
    const formatSel = document.getElementById("rpFormat");
    const genBtn = document.getElementById("generateBtn");
    const exportBtn = document.getElementById("exportBtn");
    const resetBtn = document.getElementById("resetReportBtn");
    const statusEl = document.getElementById("reportStatus");
    const customRangeFields = document.getElementById("rpCustomRangeFields");
    const datePickerToggle = document.getElementById("rpDatePickerToggle");
    const customRangeLabel = document.getElementById("rpCustomRangeLabel");
    const sharedDateRange = document.getElementById("dateRange");
    let customStartDate = "";
    let customEndDate = "";
    let reportGenerated = false;
    let renderLiveOverview = () => {};

    function syncCustomRangeLabel() {
      const hasRange = rangeSel.value === "custom" && Boolean(customStartDate && customEndDate);
      customRangeLabel.textContent = hasRange
        ? (customStartDate === customEndDate
          ? formatShortDateValue(customStartDate)
          : formatShortDateValue(customStartDate) + " – " + formatShortDateValue(customEndDate))
        : "";
      customRangeLabel.hidden = !hasRange;
      customRangeFields.classList.toggle("has-applied-range", hasRange);
      rangeSel.setAttribute("aria-label", hasRange
        ? "Date range: " + customRangeLabel.textContent
        : "Date range");
    }

    function syncCustomRangeVisibility() {
      const visible = rangeSel.value === "custom";
      customRangeFields.classList.toggle("is-custom", visible);
      datePickerToggle.hidden = !visible;
      if (!visible) rangeSel.removeAttribute("aria-invalid");
      syncCustomRangeLabel();
    }

    function openReportDatePicker() {
      if (!window.Portal || typeof window.Portal.openDateRangePicker !== "function") {
        setStatus("The date range calendar is unavailable. Refresh the page and try again.", "error");
        return;
      }
      const anchor = datePickerToggle && !datePickerToggle.hidden ? datePickerToggle : rangeSel;
      window.Portal.openDateRangePicker({
        anchorEl: anchor,
        restoreFocusEl: anchor,
        start: parseDateValue(customStartDate),
        end: parseDateValue(customEndDate),
        maxDays: MAX_CUSTOM_RANGE_DAYS,
        onApply: (start, end) => {
          customStartDate = localDateValue(start);
          customEndDate = localDateValue(end);
          syncCustomRangeLabel();
          refreshPreviewState();
          if (customRangeLabel.textContent) {
            Portal.toast("Report date range set to " + customRangeLabel.textContent + ".");
          }
        },
      });
    }

    function customRangeError() {
      const start = customStartDate;
      const end = customEndDate;
      const today = localDateValue(new Date());
      const earliest = shiftDateValue(today, -(MAX_CUSTOM_RANGE_DAYS - 1));
      if (!start || !end) return "Choose a date or date range.";
      if (start < earliest || end < earliest) return "Choose dates within the last 365 days.";
      if (start > today || end > today) return "Dates later than today can't be used in a report.";
      if (start > end) return "The start date must be on or before the end date.";
      const from = parseDateValue(start);
      const to = parseDateValue(end);
      if (!from || !to || daysInclusive(from, to) > MAX_CUSTOM_RANGE_DAYS) return "Choose a custom range of 365 days or less.";
      return "";
    }

    function selectedCustomPeriod() {
      const start = customStartDate;
      const end = customEndDate;
      return {
        days: daysInclusive(parseDateValue(start), parseDateValue(end)),
        start,
        end,
        label: start === end ? formatDateValue(start) : formatDateValue(start) + " – " + formatDateValue(end),
      };
    }

    syncCustomRangeVisibility();
    datePickerToggle.addEventListener("click", openReportDatePicker);
    document.addEventListener("daterange:change", (event) => {
      const { start, end } = event.detail || {};
      if (!start || !end) return;
      appliedCustomBounds = { start: localDateValue(start), end: localDateValue(end) };
      renderLiveOverview();
    });

    function setStatus(message, state) {
      statusEl.textContent = message;
      statusEl.className = "report-status is-" + (state || "info");
      statusEl.hidden = !message;
    }

    try {
      await Data.ready; // signed-in check (Supabase mode)
    } catch (err) {
      console.error("[APUYA] report data unavailable:", err);
      setStatus("Couldn't load report data. Refresh the page and try again.", "error");
      Portal.toast("Couldn't load report data. Please try again.", 5200);
      return;
    }

    function updateBranchOptions() {
      const previous = branchSel.value;
      const catalog = window.ApuyaImsCatalog;
      const branchKey = (name) => catalog?.branchKey
        ? catalog.branchKey(name)
        : String(name || "").trim().replace(/[\s_]+/g, " ").toLocaleUpperCase();
      const sourceBranches = new Map();
      liveInventoryRows.forEach((row) => {
        const name = String(row.branch || "").trim();
        const key = branchKey(name);
        if (name && key && key !== "MAIN" && !sourceBranches.has(key)) sourceBranches.set(key, name);
      });

      const available = new Map();
      (catalog?.branches || []).forEach(([key, label]) => {
        const normalized = branchKey(key);
        if (!normalized || normalized === "MAIN") return;
        const value = sourceBranches.get(normalized) || label;
        const display = catalog?.branchOptionLabel ? catalog.branchOptionLabel(value) : label;
        available.set(normalized, { value, display });
      });
      [...sourceBranches.entries()]
        .filter(([key]) => !available.has(key))
        .sort((a, b) => a[1].localeCompare(b[1]))
        .forEach(([key, value]) => available.set(key, {
          value,
          display: catalog?.branchOptionLabel ? catalog.branchOptionLabel(value) : value,
        }));

      const branches = [...available.values()];
      branchSel.replaceChildren(new Option("Select branch", "", true, true));
      branchSel.options[0].disabled = true;
      branchSel.add(new Option("All Branch", "All Branch"));
      branches.forEach(({ value, display }) => branchSel.add(new Option(display, value)));
      branchSel.value = branches.some(({ value }) => value === previous) || previous === "All Branch" ? previous : "";
      branchPicker.render();
      branchPicker.syncTrigger();
    }

    renderLiveOverview = (override) => {
      const filters = selectedOverviewFilters();
      if (override) {
        if (override.branch !== undefined) filters.branch = String(override.branch || "").trim();
        if (override.date !== undefined) {
          const range = String(override.date || "").trim();
          filters.date = range;
          filters.bounds = range === "custom-applied" ? appliedCustomBounds : periodBounds(range);
        }
        if (override.search !== undefined) filters.search = String(override.search || "").trim().toLowerCase();
      }
      overviewFilterState = { branch: filters.branch, date: filters.date, search: filters.search };
      const horizon = resolveForecastHorizon(filters.date, filters.bounds);
      updateOverviewFilterIndicators(filters, horizon);
      renderBranchTable(liveInventoryRows, filters.bounds, filters.branch, liveDataError);
      renderForecastTable(liveForecast, liveForecastError, filters.branch, horizon);
      applyReportsSearchFilter(filters.search);
    };

    const fullscreenHandles = [
      bindReportsFullscreenToggle({
        target: document.getElementById("reportForecastCard"),
        button: document.getElementById("reportForecastFullscreenBtn"),
        openLabel: "Open demand forecast in full screen",
        exitLabel: "Exit demand forecast full screen",
      }),
      bindReportsFullscreenToggle({
        target: document.getElementById("reportBranchCard"),
        button: document.getElementById("reportBranchFullscreenBtn"),
        openLabel: "Open branch comparative analysis in full screen",
        exitLabel: "Exit branch comparative analysis full screen",
      }),
      bindReportsFullscreenToggle({
        target: document.getElementById("reportExportCard"),
        button: document.getElementById("reportExportFullscreenBtn"),
        openLabel: "Open report preview in full screen",
        exitLabel: "Exit report preview full screen",
      }),
    ];

    let activeRefresh = null;
    async function refreshLiveData() {
      if (activeRefresh) return activeRefresh;
      activeRefresh = (async () => {
        if (Data.mode !== "supabase" || !Data.client) {
          liveInventoryRows = [];
          liveForecast = null;
          liveDataError = new Error("Live Apuya DSS data is not connected.");
          liveForecastError = liveDataError;
          updateBranchOptions();
          renderLiveOverview();
          return;
        }

        const [inventoryResult, forecastResult] = await Promise.allSettled([
          Data.ims.loadInventoryEntries(),
          Data.demandForecast.list(),
        ]);
        if (inventoryResult.status === "fulfilled") {
          liveInventoryRows = Array.isArray(inventoryResult.value) ? inventoryResult.value : [];
          liveDataError = null;
        } else {
          liveInventoryRows = [];
          liveDataError = inventoryResult.reason;
          console.warn("[APUYA Reports] Could not load live IMS inventory entries.", inventoryResult.reason);
        }
        if (forecastResult.status === "fulfilled") {
          liveForecast = forecastResult.value;
          liveForecastError = null;
        } else {
          liveForecast = null;
          liveForecastError = forecastResult.reason;
          console.warn("[APUYA Reports] Could not load live IMS demand forecast.", forecastResult.reason);
        }
        updateBranchOptions();
        renderLiveOverview();
      })();
      try {
        await activeRefresh;
      } finally {
        activeRefresh = null;
      }
    }

    let livePoll = null;
    let liveDebounce = null;
    let liveChannel = null;
    const scheduleLiveRefresh = () => {
      window.clearTimeout(liveDebounce);
      liveDebounce = window.setTimeout(() => { void refreshLiveData(); }, 250);
    };
    const startLivePoll = () => {
      if (livePoll) return;
      livePoll = window.setInterval(() => { void refreshLiveData(); }, 30000);
    };
    if (Data.client?.channel) {
      liveChannel = Data.client.channel("reports-ims-inventory-live")
        .on("postgres_changes", {
          event: "*", schema: "public", table: "ims_live_records", filter: "source_table=eq.inventory_entries",
        }, scheduleLiveRefresh)
        .subscribe((state) => {
          if (state === "SUBSCRIBED") {
            window.clearInterval(livePoll);
            livePoll = null;
            void refreshLiveData();
          } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(state)) {
            startLivePoll();
          }
        });
    } else {
      startLivePoll();
    }

    const searchInput = document.getElementById("pageSearch");
    const onSearchInput = () => applyReportsSearchFilter();
    if (searchInput) searchInput.addEventListener("input", onSearchInput);

    const onDateChange = () => {
      if (sharedDateRange && sharedDateRange.value !== "custom" && sharedDateRange.value !== "custom-applied") {
        appliedCustomBounds = null;
      }
      renderLiveOverview({ date: sharedDateRange ? sharedDateRange.value : "" });
    };
    if (sharedDateRange) sharedDateRange.addEventListener("change", onDateChange);

    const onFiltersApplied = (event) => {
      const detail = event.detail || {};
      if (detail.date !== "custom-applied") appliedCustomBounds = null;
      renderLiveOverview({
        branch: detail.branch || "",
        date: detail.date || "",
        search: detail.search || "",
      });
    };
    document.addEventListener("apuya:filters-applied", onFiltersApplied);

    const onImsRefresh = () => { void refreshLiveData(); };
    window.addEventListener("apuya:ims-refresh", onImsRefresh);

    const onVisibilityChange = () => {
      if (!document.hidden) void refreshLiveData();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    window.addEventListener("pagehide", () => {
      window.clearTimeout(liveDebounce);
      window.clearInterval(livePoll);
      if (liveChannel && Data.client?.removeChannel) void Data.client.removeChannel(liveChannel);
      fullscreenHandles.forEach((handle) => handle.destroy());
      if (searchInput) searchInput.removeEventListener("input", onSearchInput);
      if (sharedDateRange) sharedDateRange.removeEventListener("change", onDateChange);
      document.removeEventListener("apuya:filters-applied", onFiltersApplied);
      window.removeEventListener("apuya:ims-refresh", onImsRefresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }, { once: true });
    await refreshLiveData();

    let reportRequest = 0;

    function resetReportState() {
      current = null;
      reportGenerated = false;
      formatSel.value = "";
      formatSel.disabled = true;
      exportBtn.hidden = true;
      exportBtn.disabled = true;
      genBtn.disabled = true;
      genBtn.hidden = false;
      genBtn.textContent = "Generate Report";
      document.getElementById("reportDoc").hidden = true;
      document.getElementById("reportEmpty").hidden = false;
    }

    function updateResetButton() {
      resetBtn.disabled = ![typeSel, rangeSel, branchSel, formatSel].some((control) => control.value) && !customStartDate && !customEndDate;
    }

    function refreshPreviewState() {
      reportRequest += 1;
      syncCustomRangeVisibility();
      const missing = [];
      if (!typeSel.value) missing.push("report type");
      if (!rangeSel.value) missing.push("date range");
      if (rangeSel.value === "custom" && (!customStartDate || !customEndDate)) missing.push("custom dates");
      if (!branchSel.value) missing.push("branch");
      const dateError = rangeSel.value === "custom" && customStartDate && customEndDate ? customRangeError() : "";
      if (dateError) rangeSel.setAttribute("aria-invalid", "true");
      else rangeSel.removeAttribute("aria-invalid");
      resetReportState();
      updateResetButton();
      if (missing.length) {
        document.getElementById("reportPreviewHint").textContent = "Set the three report options, then generate to preview the report here.";
        setStatus(missing.includes("custom dates")
          ? "Choose a date or date range in the calendar before generating."
          : "Select a report type, date range, and branch before generating.", "info");
        return;
      }
      if (dateError) {
        document.getElementById("reportPreviewHint").textContent = "Choose a valid custom date range before generating the report.";
        setStatus(dateError, "error");
        return;
      }

      document.getElementById("reportPreviewHint").textContent = "Your settings are ready. Generate the report to see its table and unlock export.";
      genBtn.disabled = false;
      setStatus("Settings complete. Click Generate Report to build and review the report.", "info");
    }

    async function generateReport() {
      const request = ++reportRequest;
      const type = typeSel.value;
      const range = rangeSel.value;
      const branch = branchSel.value;
      const dateError = range === "custom" ? customRangeError() : "";
      if (!type || !range || !branch || dateError) {
        if (dateError) {
          refreshPreviewState();
          setStatus(dateError, "error");
          return;
        }
        setStatus("Select a report type, date range, and branch before generating.", "error");
        return;
      }

      current = null;
      reportGenerated = false;
      formatSel.value = "";
      formatSel.disabled = true;
      exportBtn.hidden = true;
      exportBtn.disabled = true;
      genBtn.disabled = true;
      genBtn.textContent = "Generating…";
      document.getElementById("reportDoc").hidden = true;
      document.getElementById("reportEmpty").hidden = false;
      document.getElementById("reportPreviewHint").textContent = "Building the report table for your selected settings…";
      setStatus("Generating your report…", "info");

      try {
        const customPeriod = range === "custom" ? selectedCustomPeriod() : null;
        const rep = await build(type, range, branch, customPeriod);
        if (request !== reportRequest) return;
        rep.type = type;
        rep.title = TYPE_LABEL[type] + " Report";
        rep.rangeLabel = rep.rangeLabelOverride || (customPeriod ? customPeriod.label : RANGE_LABEL[range]);
        rep.branch = branch;
        rep.generated = new Date().toLocaleString("en-US", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
        rep.isGenerated = true;
        rep.by = who();
        current = rep;
        reportGenerated = true;
        renderDoc(rep);
        Data.log("Generated " + current.title + " (" + current.rangeLabel + ", " + current.branch + ")");
        formatSel.disabled = false;
        exportBtn.hidden = false;
        exportBtn.disabled = !formatSel.value;
        genBtn.hidden = true;
        setStatus("Report generated. Review the table, choose an export format, then click Export Report.", "success");
        Portal.toast("Report generated and ready to export.");
      } catch (err) {
        if (request !== reportRequest) return;
        console.error("[APUYA] report generation failed:", err);
        genBtn.disabled = false;
        genBtn.hidden = false;
        genBtn.textContent = "Generate Report";
        document.getElementById("reportPreviewHint").textContent = "The report could not be generated. Check your connection and try again.";
        setStatus("Couldn't generate the report. Check your connection, then try again.", "error");
        Portal.toast("Couldn't generate the report: " + (err && err.message ? err.message : "please try again"), 5200);
      }
    }

    [typeSel, branchSel].forEach((select) => select.addEventListener("change", refreshPreviewState));
    rangeSel.addEventListener("change", () => {
      syncCustomRangeVisibility();
      if (rangeSel.value === "custom") openReportDatePicker();
      refreshPreviewState();
    });
    formatSel.addEventListener("change", () => {
      updateResetButton();
      exportBtn.disabled = !reportGenerated || !formatSel.value;
      if (reportGenerated && formatSel.value) setStatus("Export format selected. Your report is ready to export.", "success");
    });

    resetBtn.addEventListener("click", () => {
      typeSel.value = "";
      rangeSel.value = "";
      customStartDate = customEndDate = "";
      syncCustomRangeLabel();
      branchSel.value = "";
      branchPicker.syncTrigger();
      branchPicker.render();
      formatSel.value = "";
      refreshPreviewState();
      setStatus("Selections cleared. Choose a report type, date range, and branch to start again.", "info");
    });

    genBtn.addEventListener("click", generateReport);

    exportBtn.addEventListener("click", () => {
      try {
        exportCurrent();
        const message = formatSel.value === "pdf"
          ? "PDF export started. Check your downloads."
          : (formatSel.value === "xls" ? "Excel export started. Check your downloads." : "CSV export started. Check your downloads.");
        setStatus(message, "success");
        Portal.toast(message);
      } catch (err) {
        console.error("[APUYA] report export failed:", err);
        const message = err && err.message ? err.message : "Please choose a format and try again.";
        setStatus("Couldn't export the report. " + message, "error");
        Portal.toast("Couldn't export the report. " + message, 5200);
      }
    });
    setStatus("Select a report type, date range, and branch to begin.", "info");
  });

  window.ApuyaReports = {
    periodBounds,
    filterSoldRows,
    formatProjectedDemand,
    resolveForecastHorizon,
    projectDemandForHorizon,
    buildInventoryReportRows,
    bindReportsFullscreenToggle,
  };
})();
