// APUYA: DSS - Dashboard KPI data and page behavior.
// The shared shell (sidebar, filters, toasts and topbar buttons) lives in portal.js.

(() => {
  "use strict";

  const PAGE_SIZE = 1000;
  const INVENTORY_SOURCE = "inventory_entries";
  const TANK_SOURCE = "tank_transactions";
  const REALTIME_CHANNEL = "dashboard-operational-kpis";
  const ALERT_POLL_INTERVAL = 30000;
  const INVENTORY_RECONCILIATION_FIELDS = [
    "beginning_stock", "added_stock", "refill_stock", "full_in", "full_out",
    "empties", "sold", "defective", "actual_count",
  ];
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

  function summarizeBranchSold(rows, selectedBranch, range, todayKey) {
    const totalsByBranch = new Map();
    let hasUndated = false;
    let hasInvalid = false;
    const branchFilter = normalizedBranchName(selectedBranch);

    rows.forEach((row) => {
      const branch = String(row.branch || "").trim();
      const branchKey = normalizedBranchName(branch);
      if (branchFilter && branchKey !== branchFilter) return;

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

    const issue = hasUndated
      ? "invalid dates"
      : hasInvalid ? "invalid sold quantities or branch names" : "";
    const branches = Array.from(totalsByBranch.values())
      .sort((a, b) => b.total - a.total || a.branch.localeCompare(b.branch));
    return { branches, issue };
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

  function summarizeItemsSold(rows, range, selectedBranch, referenceDay) {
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
      ? "source_record_id,branch,source_event_at,product:record_data->>product,entry_date:record_data->>entry_date,sold:record_data->>sold,actual_count:record_data->>actual_count,safety_threshold:record_data->>safety_threshold"
      : "source_record_id,branch,source_event_at,entry_date:record_data->>entry_date,empties_released:record_data->>empties_released,empties_returned:record_data->>empties_returned";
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

  function alertDate(row) {
    return parseBusinessDate(row.entry_date);
  }

  function alertEventTime(row) {
    const time = Date.parse(row.source_event_at || "");
    if (Number.isFinite(time)) return time;
    const day = alertDate(row);
    return day ? Date.parse(day + "T12:00:00") : 0;
  }

  function latestAlertRecord(rows) {
    return rows.reduce((latest, row) => {
      if (!latest) return row;
      const date = alertDate(row);
      const latestDate = alertDate(latest);
      return date > latestDate || (date === latestDate && alertEventTime(row) > alertEventTime(latest)) ? row : latest;
    }, null);
  }

  function formatAlertTime(row) {
    const time = alertEventTime(row);
    return time
      ? new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(time)
      : "Date unavailable";
  }

  function addDashboardAlert(alerts, values) {
    const { record, ...details } = values;
    alerts.push({
      ...details,
      branchLabel: displayBranchName(values.branch),
      detectedAt: formatAlertTime(record),
      date: alertDate(record),
    });
  }

  function groupInventoryRows(rows, filters, range, todayKey, notices) {
    const groups = new Map();
    rows.forEach((row) => {
      if (filters.branch && normalizedBranchName(row.branch) !== normalizedBranchName(filters.branch)) return;
      const date = alertDate(row);
      if (!date) {
        notices.add("Some inventory variance checks are unavailable because an IMS entry has no valid date.");
        return;
      }
      if (date > todayKey || (range && !rangeContains(range, date))) return;

      const branch = String(row.branch || "").trim();
      const product = String(row.product || "").trim();
      if (!branch || !product) {
        notices.add("Some inventory variance checks are unavailable because an IMS entry has no branch or product.");
        return;
      }
      const key = normalizedBranchName(branch) + "\u0000" + product.toLocaleLowerCase();
      let group = groups.get(key);
      if (!group) {
        group = { branch, product, rows: [] };
        groups.set(key, group);
      }
      group.rows.push(row);
    });
    return groups;
  }

  function buildDashboardAlerts(inventoryRows, tankRows, filters, range, todayKey) {
    const alerts = [];
    const notices = new Set();

    groupInventoryRows(inventoryRows, filters, range, todayKey, notices).forEach((group) => {
      const record = latestAlertRecord(group.rows);
      const quantities = Object.fromEntries(INVENTORY_RECONCILIATION_FIELDS.map((field) => [field, normalizedQuantity(record[field])]));
      if (INVENTORY_RECONCILIATION_FIELDS.some((field) => quantities[field] === null)) {
        notices.add("Some inventory variance checks are unavailable because required IMS stock-count fields are missing or invalid.");
        return;
      }
      const expected = Math.max(0,
        quantities.beginning_stock + quantities.added_stock + quantities.refill_stock + quantities.full_in
        - quantities.full_out - quantities.empties - quantities.sold - quantities.defective
      );
      const physical = quantities.actual_count;
      const variance = Math.round((physical - expected) * 100) / 100;
      if (!variance) return;

      addDashboardAlert(alerts, {
        type: "Inventory variance",
        title: "Inventory variance — " + displayBranchName(group.branch) + " (" + group.product + ")",
        description: "IMS remaining: " + numberFormat.format(expected) + " units; physical count: " + numberFormat.format(physical) + " units; variance: " + (variance > 0 ? "+" : "") + numberFormat.format(variance) + ".",
        branch: group.branch,
        severity: "Review",
        severityClass: "badge-orange",
        tone: "orange",
        action: "Review the IMS stock movements and physical count.",
        linkText: "Review inventory records",
        record,
      });
    });

    buildStockAlerts(inventoryRows, filters, range, todayKey, alerts, notices);
    buildTankAlerts(tankRows, filters, range, todayKey, alerts, notices);
    alerts.sort((a, b) => b.date.localeCompare(a.date) || a.type.localeCompare(b.type));
    return { alerts, notices: Array.from(notices) };
  }

  function buildStockAlerts(rows, filters, range, todayKey, alerts, notices) {
    const canForecast = typeof window.Data?.ims?.forecastDemand === "function";
    if (!canForecast) {
      notices.add("Stock depletion projections are unavailable because the IMS forecast function is not available.");
    }

    const firstHistoryDay = dateKey(shiftDay(localDay(new Date()), -29));
    const groups = new Map();
    rows.forEach((row) => {
      if (filters.branch && normalizedBranchName(row.branch) !== normalizedBranchName(filters.branch)) return;
      const date = alertDate(row);
      if (!date) {
        notices.add("Some stock alert checks are unavailable because an IMS inventory entry has no valid date.");
        return;
      }
      if (date < firstHistoryDay || date > todayKey) return;
      const branch = String(row.branch || "").trim();
      const product = String(row.product || "").trim();
      if (!branch || !product) {
        notices.add("Some stock alert checks are unavailable because an IMS entry has no branch or product.");
        return;
      }
      const key = normalizedBranchName(branch) + "\u0000" + product.toLocaleLowerCase();
      if (!groups.has(key)) groups.set(key, { branch, product, rows: [] });
      groups.get(key).rows.push(row);
    });

    groups.forEach((group) => {
      const current = latestAlertRecord(group.rows);
      const date = alertDate(current);
      if (range && !rangeContains(range, date)) return;
      const physical = normalizedQuantity(current.actual_count);
      if (physical === null) {
        notices.add("Some stock alert checks are unavailable because the latest IMS physical count is missing or invalid.");
        return;
      }
      if (physical === 0) {
        addDashboardAlert(alerts, {
          type: "Out of stock",
          title: "Out of stock — " + displayBranchName(group.branch) + " (" + group.product + ")",
          description: "The latest IMS physical count is 0 units.",
          branch: group.branch,
          severity: "Critical",
          severityClass: "badge-red",
          tone: "red",
          action: "Verify the current physical count and replenishment status in IMS.",
          linkText: "Review inventory records",
          record: current,
        });
        return;
      }

      const safetyThreshold = normalizedQuantity(current.safety_threshold);
      if (safetyThreshold === null) {
        notices.add("Some low-stock checks are unavailable because an IMS safety threshold is missing or invalid.");
      } else if (physical <= safetyThreshold) {
        addDashboardAlert(alerts, {
          type: "Low stock",
          title: "Low stock — " + displayBranchName(group.branch) + " (" + group.product + ")",
          description: "The latest IMS physical count is " + numberFormat.format(physical) + " units, at or below the stored safety threshold of " + numberFormat.format(safetyThreshold) + " units.",
          branch: group.branch,
          severity: "Low",
          severityClass: "badge-orange",
          tone: "orange",
          action: "Review the current inventory and replenish if needed.",
          linkText: "Review inventory records",
          record: current,
        });
      }

      if (!canForecast) return;

      const forecast = window.Data.ims.forecastDemand(group.rows, { branch: group.branch, now: new Date() });
      if (!forecast || forecast.state !== "ready") {
        if (forecast?.state === "invalid") notices.add("Some stock depletion checks are unavailable because IMS sold-quantity dates or values are invalid.");
        else notices.add("Stock depletion projections need at least three distinct dated IMS sold-quantity days per branch and product.");
        return;
      }
      if (!Array.isArray(forecast.predictedDays)) {
        notices.add("Some stock depletion checks are unavailable because the IMS forecast returned incomplete data.");
        return;
      }
      let projected = 0;
      let depletedOn = null;
      for (const day of forecast.predictedDays) {
        const quantity = Number(day.value);
        if (!Number.isFinite(quantity) || quantity < 0) {
          notices.add("Some stock depletion checks are unavailable because the IMS forecast returned an invalid quantity.");
          return;
        }
        projected += quantity;
        if (projected >= physical) {
          depletedOn = day;
          break;
        }
      }
      if (!depletedOn) return;

      addDashboardAlert(alerts, {
        type: "Projected stock depletion",
        title: "Projected stock depletion — " + displayBranchName(group.branch) + " (" + group.product + ")",
        description: "The seven-day IMS sold-quantity projection reaches the latest physical count of " + numberFormat.format(physical) + " units by " + depletedOn.date + ".",
        branch: group.branch,
        severity: "Review",
        severityClass: "badge-orange",
        tone: "orange",
        action: "Review the sold-quantity history and physical stock count in IMS.",
        linkText: "Review inventory records",
        record: current,
      });
    });
  }

  function buildTankAlerts(rows, filters, range, todayKey, alerts, notices) {
    const groups = new Map();
    rows.forEach((row) => {
      if (filters.branch && normalizedBranchName(row.branch) !== normalizedBranchName(filters.branch)) return;
      const date = alertDate(row);
      if (!date) {
        notices.add("Some empty-tank checks are unavailable because an IMS movement has no valid date.");
        return;
      }
      if (date > todayKey || (range && !rangeContains(range, date))) return;
      const branch = String(row.branch || "").trim();
      const released = normalizedQuantity(row.empties_released);
      const returned = normalizedQuantity(row.empties_returned);
      if (!branch || released === null || returned === null) {
        notices.add("Some empty-tank checks are unavailable because IMS release or return quantities are missing or invalid.");
        return;
      }
      const key = normalizedBranchName(branch);
      if (!groups.has(key)) groups.set(key, { branch, released: 0, returned: 0, rows: [] });
      const group = groups.get(key);
      group.released += released;
      group.returned += returned;
      group.rows.push(row);
    });

    groups.forEach((group) => {
      const outstanding = Math.round((group.released - group.returned) * 100) / 100;
      if (outstanding < 0) {
        notices.add("Some empty-tank balances are unavailable because returns exceed recorded releases in IMS.");
        return;
      }
      if (!outstanding) return;
      addDashboardAlert(alerts, {
        type: "Outstanding empty tanks",
        title: "Outstanding empty tanks — " + displayBranchName(group.branch),
        description: numberFormat.format(group.released) + " empties released; " + numberFormat.format(group.returned) + " returned; " + numberFormat.format(outstanding) + " remain outstanding.",
        branch: group.branch,
        severity: "Review",
        severityClass: "badge-orange",
        tone: "orange",
        action: "Follow up the outstanding tank return in IMS.",
        linkText: "Review tank movements",
        record: latestAlertRecord(group.rows),
      });
    });
  }

  function createAlertCard(alert) {
    const article = document.createElement("article");
    article.className = "alert-card";
    article.dataset.filterItem = "";
    article.dataset.branch = normalizedBranchName(alert.branch);
    article.dataset.date = alert.date + "T12:00:00";

    const tile = document.createElement("span");
    tile.className = "tile " + alert.tone;
    tile.innerHTML = '<svg class="icon" width="20" height="20" aria-hidden="true"><use href="#icon-warning"></use></svg>';
    const body = document.createElement("div");
    body.className = "alert-body";
    const title = document.createElement("h3");
    title.className = "alert-title";
    title.textContent = alert.title;
    const description = document.createElement("p");
    description.className = "alert-desc";
    description.textContent = alert.description;
    const link = document.createElement("a");
    link.className = "alert-link";
    link.href = "inventory-tanks.html";
    link.textContent = "→ " + alert.linkText;
    body.append(title, description, link);

    const meta = document.createElement("div");
    meta.className = "alert-meta";
    const badge = document.createElement("span");
    badge.className = "badge " + alert.severityClass;
    badge.textContent = alert.severity;
    const time = document.createElement("span");
    time.className = "alert-time";
    time.textContent = alert.detectedAt;
    meta.append(badge, time);
    article.append(tile, body, meta);
    return article;
  }

  function appendAlertRetry(parent) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn-outline";
    button.dataset.alertRetry = "";
    button.textContent = "Retry";
    parent.appendChild(button);
  }

  function updateAlertEmptyNotes() {
    ["alertsPanel", "alertSummaryWrap"].forEach((id) => {
      const group = document.getElementById(id);
      const note = group?.querySelector(".empty-note");
      if (!group || !note) return;
      const items = Array.from(group.querySelectorAll("[data-filter-item]"));
      const hasSearch = Boolean(String(document.getElementById("pageSearch")?.value || "").trim());
      note.hidden = group.dataset.alertsReady !== "true" || !hasSearch || !items.length || items.some((item) => !item.hidden);
    });
  }

  function renderAlertState(message, retryable) {
    const panel = document.getElementById("alertsPanel");
    const panelState = document.getElementById("alertsState");
    const summary = document.getElementById("alertSummaryBody");
    const summaryWrap = document.getElementById("alertSummaryWrap");
    const summaryState = document.getElementById("alertSummaryState");
    if (!panel || !panelState || !summary) return;
    panel.dataset.alertsReady = "false";
    if (summaryWrap) summaryWrap.dataset.alertsReady = "false";
    panel.querySelectorAll(".alert-card").forEach((card) => card.remove());
    panelState.replaceChildren(document.createTextNode(message));
    panelState.hidden = false;
    if (retryable) appendAlertRetry(panelState);
    const isLoading = message.startsWith("Loading");
    panel.setAttribute("aria-busy", String(isLoading));

    if (summaryState) {
      summaryState.textContent = "";
      summaryState.hidden = true;
    }
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.className = "muted ta-center";
    cell.colSpan = 6;
    cell.appendChild(document.createTextNode(message));
    if (retryable) appendAlertRetry(cell);
    row.appendChild(cell);
    summary.replaceChildren(row);
    summary.setAttribute("aria-busy", String(isLoading));
    updateAlertEmptyNotes();
  }

  function renderDashboardAlerts(inventoryRows, tankRows, filters, range, todayKey) {
    const panel = document.getElementById("alertsPanel");
    const panelState = document.getElementById("alertsState");
    const summary = document.getElementById("alertSummaryBody");
    const summaryWrap = document.getElementById("alertSummaryWrap");
    const summaryState = document.getElementById("alertSummaryState");
    if (!panel || !panelState || !summary || !summaryWrap) return;
    const result = buildDashboardAlerts(inventoryRows, tankRows, filters, range, todayKey);
    panel.dataset.alertsReady = "true";
    summaryWrap.dataset.alertsReady = "true";
    panel.querySelectorAll(".alert-card").forEach((card) => card.remove());
    result.alerts.forEach((alert) => panel.insertBefore(createAlertCard(alert), panelState));
    panelState.hidden = false;

    let state = result.notices.join(" ");
    if (!result.alerts.length) {
      state = [inventoryRows.length || tankRows.length
        ? "No alert conditions are present in the synced IMS records for this filter."
        : "No synced IMS inventory or tank movement records are available for alert checks.", state].filter(Boolean).join(" ");
    }
    panelState.textContent = state;
    panelState.hidden = !state;
    if (summaryState) {
      summaryState.textContent = result.alerts.length ? state : "";
      summaryState.hidden = !result.alerts.length || !state;
    }

    if (!result.alerts.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.className = "muted ta-center";
      cell.colSpan = 6;
      cell.textContent = state;
      row.appendChild(cell);
      summary.replaceChildren(row);
    } else {
      const rows = document.createDocumentFragment();
      result.alerts.forEach((alert) => {
        const row = document.createElement("tr");
        row.dataset.filterItem = "";
        row.dataset.branch = normalizedBranchName(alert.branch);
        row.dataset.date = alert.date + "T12:00:00";
        [alert.type, alert.description, alert.branchLabel].forEach((value) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.appendChild(cell);
        });
        const severity = document.createElement("td");
        const badge = document.createElement("span");
        badge.className = "badge " + alert.severityClass;
        badge.textContent = alert.severity;
        severity.appendChild(badge);
        row.appendChild(severity);
        [alert.detectedAt, alert.action].forEach((value) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.appendChild(cell);
        });
        rows.appendChild(row);
      });
      summary.replaceChildren(rows);
    }
    panel.setAttribute("aria-busy", "false");
    summary.setAttribute("aria-busy", "false");
    const search = document.getElementById("pageSearch");
    if (search) search.dispatchEvent(new Event("input", { bubbles: true }));
    updateAlertEmptyNotes();
  }

  function initDashboardKpis() {
    const cards = new Map(Array.from(document.querySelectorAll("[data-kpi]")).map((card) => [card.dataset.kpi, card]));
    const itemsSoldCard = cards.get("items-sold");
    const stockCard = cards.get("stock-level");
    const tanksCard = cards.get("empties-out");
    const forecastCard = cards.get("forecast-demand");
    const branchSoldTableBody = document.getElementById("branchSoldTableBody");
    const branchPerformanceRows = document.getElementById("branchPerformanceRows");
    const branchPerformanceState = document.getElementById("branchPerformanceState");
    const branchPerformanceTooltip = document.getElementById("branchPerformanceTooltip");
    if (!itemsSoldCard || !stockCard || !tanksCard || !forecastCard) return;

    const dateSelect = document.getElementById("dateRange");
    let customRange = null;
    let filterSelection = null;
    let realtimeChannel = null;
    let refreshTimer = 0;
    let pollTimer = 0;
    let pageHiding = false;
    let loading = false;
    let requestStarted = false;
    let refreshPending = false;
    let initialLoadStarted = false;
    let activeKpiFilterKey = null;
    let tooltipRow = null;

    function hideBranchPerformanceTooltip() {
      if (tooltipRow) tooltipRow.removeAttribute("aria-describedby");
      tooltipRow = null;
      if (branchPerformanceTooltip) branchPerformanceTooltip.hidden = true;
    }

    function showBranchPerformanceTooltip(row) {
      if (!branchPerformanceTooltip || !row || row.hidden) return;
      tooltipRow = row;
      branchPerformanceTooltip.textContent = row.dataset.snapshotTooltip || "";
      branchPerformanceTooltip.hidden = false;
      row.setAttribute("aria-describedby", branchPerformanceTooltip.id);

      const rowBox = row.getBoundingClientRect();
      const tipBox = branchPerformanceTooltip.getBoundingClientRect();
      const header = document.querySelector(".topbar");
      const topLimit = header ? header.getBoundingClientRect().bottom + 8 : 8;
      const bottomLimit = window.innerHeight - tipBox.height - 8;
      const canShowBelow = rowBox.bottom + tipBox.height + 8 <= window.innerHeight;
      const preferredTop = canShowBelow ? rowBox.bottom + 8 : rowBox.top - tipBox.height - 8;
      const top = Math.max(topLimit, Math.min(preferredTop, Math.max(topLimit, bottomLimit)));
      const left = Math.max(12, Math.min(
        rowBox.left + (rowBox.width - tipBox.width) / 2,
        window.innerWidth - tipBox.width - 12,
      ));
      branchPerformanceTooltip.style.top = top + "px";
      branchPerformanceTooltip.style.left = left + "px";
    }

    if (branchPerformanceRows && branchPerformanceTooltip) {
      branchPerformanceRows.addEventListener("pointerover", (event) => {
        const row = event.target instanceof Element && event.target.closest(".bar-row[data-snapshot-tooltip]");
        if (row && branchPerformanceRows.contains(row)) showBranchPerformanceTooltip(row);
      });
      branchPerformanceRows.addEventListener("pointerout", (event) => {
        if (!tooltipRow || !(event.target instanceof Element)) return;
        const row = event.target.closest(".bar-row[data-snapshot-tooltip]");
        if (row !== tooltipRow || row.contains(event.relatedTarget)) return;
        if (document.activeElement !== row) hideBranchPerformanceTooltip();
      });
      branchPerformanceRows.addEventListener("focusin", (event) => {
        const row = event.target instanceof Element && event.target.closest(".bar-row[data-snapshot-tooltip]");
        if (row && branchPerformanceRows.contains(row)) showBranchPerformanceTooltip(row);
      });
      branchPerformanceRows.addEventListener("focusout", (event) => {
        if (tooltipRow && event.target === tooltipRow && !tooltipRow.matches(":hover")) hideBranchPerformanceTooltip();
      });
      document.addEventListener("scroll", hideBranchPerformanceTooltip, true);
      window.addEventListener("resize", hideBranchPerformanceTooltip);
    }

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
      render(itemsSoldCard, "loading", "—", message, "Calculating the selected period from synced IMS sold quantities.", "items sold");
      render(stockCard, "loading", "—", message, "Summing the latest physical count for each IMS branch and product.", "units in stock");
      render(tanksCard, "loading", "—", message, "Calculating released empties minus returned empties from IMS.", "empty tanks outstanding");
      render(forecastCard, "loading", "—", message, "Fitting a seven-day linear regression to recent dated IMS sold quantities.", "items expected over the next seven days");
      showBranchSoldTableMessage("Loading sold quantities from IMS…", true);
      showBranchPerformanceMessage("Loading branch sold quantities from IMS…", "loading");
      renderAlertState("Loading alerts from IMS…", false);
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
      const summary = summarizeBranchSold(rows, filters.branch, range, todayKey);
      if (summary.issue) {
        showBranchSoldTableMessage("Cannot compare branches: some matching IMS records have " + summary.issue + ".");
        return;
      }

      const branches = summary.branches;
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

    function showBranchPerformanceMessage(message, state) {
      hideBranchPerformanceTooltip();
      if (!branchPerformanceRows || !branchPerformanceState) return;
      branchPerformanceRows.replaceChildren();
      branchPerformanceRows.setAttribute("aria-busy", String(state === "loading"));
      branchPerformanceState.dataset.state = state || "empty";
      branchPerformanceState.textContent = message;
      branchPerformanceState.hidden = false;
    }

    function renderBranchPerformance(rows, filters, range, todayKey) {
      if (!branchPerformanceRows || !branchPerformanceState) return;
      hideBranchPerformanceTooltip();
      const summary = summarizeBranchSold(rows, filters.branch, range, todayKey);
      if (summary.issue) {
        showBranchPerformanceMessage("Cannot compare branches: some matching IMS records have " + summary.issue + ".", "error");
        return;
      }

      const branches = summary.branches;
      if (!branches.length) {
        showBranchPerformanceMessage("No IMS sold quantities are available for this branch and date range.", "empty");
        return;
      }

      const leader = branches[0];
      const fragment = document.createDocumentFragment();
      branches.forEach(({ branch, total }) => {
        const relative = leader.total > 0 ? Math.floor((total / leader.total) * 100) : 0;
        const color = relative >= 80 ? "green" : relative >= 50 ? "orange" : "red";
        const detail = leader.total > 0
          ? "IMS: " + numberFormat.format(total) + " items sold · " + relative + "% of leader (" + leader.branch + ") · " + formatPeriod(range) + "."
          : "IMS: 0 items sold · No positive branch total to compare · " + formatPeriod(range) + ".";
        const row = document.createElement("div");
        row.className = "bar-row";
        row.dataset.filterItem = "";
        row.dataset.branch = normalizedBranchName(branch);
        row.dataset.snapshotTooltip = detail;
        row.tabIndex = 0;
        row.setAttribute("aria-label", detail);

        const label = document.createElement("span");
        label.className = "bar-label";
        label.textContent = branch;
        const track = document.createElement("span");
        track.className = "bar-track";
        track.setAttribute("aria-hidden", "true");
        const fill = document.createElement("span");
        fill.className = "bar-fill " + color;
        fill.style.width = relative + "%";
        track.appendChild(fill);
        const value = document.createElement("span");
        value.className = "bar-value";
        value.textContent = relative + "%";

        row.append(label, track, value);
        fragment.appendChild(row);
      });

      branchPerformanceRows.replaceChildren(fragment);
      branchPerformanceRows.setAttribute("aria-busy", "false");
      branchPerformanceState.hidden = true;
      const search = document.getElementById("pageSearch");
      if (search) search.dispatchEvent(new Event("input", { bubbles: true }));
    }

    function renderItemsSold(rows, filters, range, todayKey) {
      const current = summarizeItemsSold(rows, range, filters.branch, todayKey);
      if (current.undated || current.invalid) {
        const message = current.undated
          ? "Some IMS entries have no valid date; this total may be incomplete. Check the source dates and retry."
          : "Some IMS entries have invalid sold quantities; this total may be incomplete. Check the source quantities and retry.";
        render(itemsSoldCard, "error", "—", "Check IMS data", message, "items sold");
        return;
      }
      if (!current.count) {
        const message = current.future
          ? "Only future-dated entries were found; no past sold-quantity total is available."
          : range ? "No IMS inventory entries are recorded for this period." : "No sold-quantity records are in the DSS mirror yet.";
        render(itemsSoldCard, "empty", "—", "No IMS records", message + " Recheck reloads DSS; it does not start an IMS sync.", "items sold");
        return;
      }

      let comparison = "All-time total";
      if (!range && current.future) comparison = "All-time total; future-dated entries excluded.";
      if (range) {
        const previous = summarizeItemsSold(rows, previousDateRange(range), filters.branch, todayKey);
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
      render(itemsSoldCard, "ready", numberFormat.format(current.total), comparison, "Source: IMS inventory entries · " + scope + " · " + latestEventLabel(rows, filters.branch), current.total === 1 ? "item sold" : "items sold");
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
      render(forecastCard, "ready", numberFormat.format(Math.round(forecast.total)), status, detail, "items expected over the next seven days");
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
          renderItemsSold(rows, filters, range, todayKey);
          renderStock(rows, filters, todayKey);
          renderForecast(rows, filters);
          renderBranchSoldTable(rows, filters, range, todayKey);
          renderBranchPerformance(rows, filters, range, todayKey);
        } else {
          const message = statusTextForError(inventoryResult.reason, "sold quantities, stock and forecast");
          render(itemsSoldCard, "error", "—", "Data unavailable", message, "items sold");
          render(stockCard, "error", "—", "Data unavailable", message, "units in stock");
          render(forecastCard, "error", "—", "Data unavailable", message, "items expected over the next seven days");
          showBranchSoldTableMessage("Could not load branch sold quantities from IMS. " + message);
          showBranchPerformanceMessage("Could not load branch sold quantities from IMS. " + message, "error");
        }
        if (tankResult.status === "fulfilled") renderTanks(tankResult.value, filters);
        else render(tanksCard, "error", "—", "Data unavailable", statusTextForError(tankResult.reason, "tank movements"), "empty tanks outstanding");

        if (inventoryResult.status === "fulfilled" && tankResult.status === "fulfilled") {
          try {
            renderDashboardAlerts(inventoryResult.value, tankResult.value, filters, range, todayKey);
          } catch (alertError) {
            console.warn("[APUYA Dashboard] Could not calculate live alerts.", alertError);
            renderAlertState("Couldn't calculate alerts from the synced IMS records. Check the source fields and retry.", true);
          }
        } else {
          const reason = inventoryResult.status === "rejected" ? inventoryResult.reason : tankResult.reason;
          renderAlertState(statusTextForError(reason, "alerts"), true);
        }
      } catch (error) {
        console.warn("[APUYA Dashboard] Could not load live KPI records.", error);
        const message = statusTextForError(error, "dashboard metrics");
        render(itemsSoldCard, "error", "—", "Data unavailable", message, "items sold");
        render(stockCard, "error", "—", "Data unavailable", message, "units in stock");
        render(tanksCard, "error", "—", "Data unavailable", message, "empty tanks outstanding");
        render(forecastCard, "error", "—", "Data unavailable", message, "items expected over the next seven days");
        showBranchSoldTableMessage("Could not load branch sold quantities from IMS. " + message);
        showBranchPerformanceMessage("Could not load branch sold quantities from IMS. " + message, "error");
        renderAlertState(statusTextForError(error, "alerts"), true);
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
      if (realtimeChannel) return;
      const startPolling = () => {
        if (!pageHiding && !pollTimer) pollTimer = window.setInterval(() => { void refresh(); }, ALERT_POLL_INTERVAL);
      };
      const stopPolling = () => {
        window.clearInterval(pollTimer);
        pollTimer = 0;
      };
      if (typeof client.channel !== "function") {
        startPolling();
        return;
      }
      try {
        realtimeChannel = client
          .channel(REALTIME_CHANNEL)
          .on("postgres_changes", { event: "*", schema: "public", table: "ims_live_records" }, () => {
            // Delete payloads can omit source_table; refresh for any mirror row event.
            scheduleRefresh();
          })
          .subscribe((state) => {
            if (state === "SUBSCRIBED") {
              stopPolling();
            } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(state)) {
              console.warn("[APUYA Dashboard] IMS live updates are unavailable; polling fallback started.");
              startPolling();
            }
          });
      } catch (error) {
        console.warn("[APUYA Dashboard] Could not subscribe to IMS live updates.", error);
        startPolling();
      }
    }

    cards.forEach((card) => {
      const retry = card.querySelector("[data-kpi-retry]");
      if (retry) retry.addEventListener("click", () => { void refresh(); });
    });
    document.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("[data-alert-retry]")) void refresh();
    });
    document.addEventListener("apuya:filters-applied", updateAlertEmptyNotes);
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
      pageHiding = true;
      window.clearTimeout(refreshTimer);
      window.clearInterval(pollTimer);
      pollTimer = 0;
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
