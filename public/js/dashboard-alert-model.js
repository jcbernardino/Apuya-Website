// Shared live alert rules used by the Dashboard and notification center.
(() => {
  "use strict";

  const RECONCILIATION_FIELDS = [
    "beginning_stock", "added_stock", "refill_stock", "full_in", "full_out",
    "empties", "sold", "defective", "actual_count",
  ];
  const numberFormat = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 2 });

  function dayKey(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  }

  function parseDay(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(year, month - 1, day);
    return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day
      ? dayKey(parsed)
      : null;
  }

  function quantity(value) {
    if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
    if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  function normalized(value) {
    return String(value || "").trim().replace(/[\s_]+/g, " ").toLocaleLowerCase();
  }

  function displayName(value) {
    const catalog = typeof window !== "undefined" ? window.ApuyaImsCatalog : null;
    if (catalog && typeof catalog.branchLabel === "function") {
      const labeled = catalog.branchLabel(value);
      if (labeled) return labeled;
    }
    return String(value || "").trim().replace(/[\s_]+/g, " ").split(" ").filter(Boolean)
      .map((word) => word[0].toLocaleUpperCase() + word.slice(1).toLocaleLowerCase()).join(" ");
  }

  function dateOf(row) {
    return parseDay(row.entry_date);
  }

  function eventTime(row) {
    const time = Date.parse(row.source_event_at || "");
    if (Number.isFinite(time)) return time;
    const day = dateOf(row);
    return day ? Date.parse(day + "T12:00:00") : 0;
  }

  function latest(rows) {
    return rows.reduce((current, row) => {
      if (!current) return row;
      const date = dateOf(row);
      const currentDate = dateOf(current);
      return date > currentDate || (date === currentDate && eventTime(row) > eventTime(current)) ? row : current;
    }, null);
  }

  function inRange(range, day) {
    if (!range) return true;
    const value = day instanceof Date ? dayKey(day) : String(day || "");
    return value >= dayKey(range.start) && value <= dayKey(range.end);
  }

  function formatTime(row) {
    const time = eventTime(row);
    return time
      ? new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(time)
      : "Date unavailable";
  }

  function makeKey(alert, row) {
    return [alert.type, normalized(alert.branch), normalized(alert.product), row.source_record_id || "",
      row.source_event_at || dateOf(row) || "", alert.description].join("|").slice(0, 512);
  }

  function push(alerts, details, row) {
    const alert = {
      ...details,
      branchLabel: displayName(details.branch),
      detectedAt: formatTime(row),
      date: dateOf(row),
      recordId: row.source_record_id || "",
    };
    alert.key = makeKey(alert, row);
    alerts.push(alert);
  }

  function derive(inventoryRows, tankRows, options) {
    const opts = options || {};
    const today = opts.today instanceof Date ? new Date(opts.today.getFullYear(), opts.today.getMonth(), opts.today.getDate()) : new Date();
    const todayKey = opts.todayKey || dayKey(today);
    const filters = { branch: String(opts.branch || "") };
    const range = opts.range || null;
    const alerts = [];
    const notices = new Set();
    const groups = new Map();

    inventoryRows.forEach((row) => {
      if (filters.branch && normalized(row.branch) !== normalized(filters.branch)) return;
      const date = dateOf(row);
      if (!date) {
        notices.add("Some IMS inventory checks are unavailable because an entry has no valid date.");
        return;
      }
      if (date > todayKey || (range && !inRange(range, date))) return;
      const branch = String(row.branch || "").trim();
      const product = String(row.product || "").trim();
      if (!branch || !product) {
        notices.add("Some IMS inventory checks are unavailable because a record has no branch or product.");
        return;
      }
      const key = normalized(branch) + "\u0000" + product.toLocaleLowerCase();
      if (!groups.has(key)) groups.set(key, { branch, product, rows: [] });
      groups.get(key).rows.push(row);
    });

    groups.forEach((group) => {
      const row = latest(group.rows);
      const values = Object.fromEntries(RECONCILIATION_FIELDS.map((field) => [field, quantity(row[field])]));
      if (RECONCILIATION_FIELDS.some((field) => values[field] === null)) {
        notices.add("Some inventory variance checks are unavailable because required IMS count fields are missing or invalid.");
      } else {
        const expected = Math.max(0, values.beginning_stock + values.added_stock + values.refill_stock + values.full_in
          - values.full_out - values.sold - values.defective);
        const variance = Math.round((values.actual_count - expected) * 100) / 100;
        if (variance) push(alerts, {
          type: "Inventory variance",
          title: "Inventory variance — " + displayName(group.branch) + " (" + group.product + ")",
          description: "IMS remaining: " + numberFormat.format(expected) + " units; physical count: " + numberFormat.format(values.actual_count) + " units; variance: " + (variance > 0 ? "+" : "") + numberFormat.format(variance) + ".",
          branch: group.branch,
          product: group.product,
          severity: "Review",
          severityClass: "badge-orange",
          tone: "orange",
          action: "Review the IMS stock movements and physical count.",
          linkText: "Review inventory records",
        }, row);
      }
    });

    const stockEnd = range && range.end instanceof Date
      ? new Date(range.end.getFullYear(), range.end.getMonth(), range.end.getDate())
      : today;
    const stockEndKey = dayKey(stockEnd);
    const firstHistoryDay = dayKey(new Date(stockEnd.getFullYear(), stockEnd.getMonth(), stockEnd.getDate() - 29));
    const stockGroups = new Map();
    inventoryRows.forEach((row) => {
      if (filters.branch && normalized(row.branch) !== normalized(filters.branch)) return;
      const date = dateOf(row);
      if (!date) return;
      if (date < firstHistoryDay || date > stockEndKey) return;
      const branch = String(row.branch || "").trim();
      const product = String(row.product || "").trim();
      if (!branch || !product) return;
      const key = normalized(branch) + "\u0000" + product.toLocaleLowerCase();
      if (!stockGroups.has(key)) stockGroups.set(key, { branch, product, rows: [] });
      stockGroups.get(key).rows.push(row);
    });

    stockGroups.forEach((group) => {
      const row = latest(group.rows);
      const date = dateOf(row);
      if (range && !inRange(range, date)) return;
      const physical = quantity(row.actual_count);
      if (physical === null) {
        notices.add("Some stock alerts are unavailable because the latest physical count is missing or invalid.");
        return;
      }
      if (physical === 0) {
        push(alerts, {
          type: "Out of stock",
          title: "Out of stock — " + displayName(group.branch) + " (" + group.product + ")",
          description: "The latest IMS physical count is 0 units.",
          branch: group.branch,
          product: group.product,
          severity: "Critical",
          severityClass: "badge-red",
          tone: "red",
          action: "Verify the physical count and replenishment status in IMS.",
          linkText: "Review inventory records",
        }, row);
        return;
      }

      const threshold = quantity(row.safety_threshold);
      if (threshold === null) notices.add("Some low-stock checks are unavailable because the stored IMS safety threshold is missing or invalid.");
      else if (physical <= threshold) push(alerts, {
        type: "Low stock",
        title: "Low stock — " + displayName(group.branch) + " (" + group.product + ")",
        description: "The latest IMS physical count is " + numberFormat.format(physical) + " units, at or below the stored safety threshold of " + numberFormat.format(threshold) + " units.",
        branch: group.branch,
        product: group.product,
        severity: "Low",
        severityClass: "badge-orange",
        tone: "orange",
        action: "Review the current inventory and replenish if needed.",
        linkText: "Review inventory records",
      }, row);

      const forecast = window.Data?.ims?.forecastDemand?.(group.rows, {
        branch: group.branch,
        startDate: firstHistoryDay,
        endDate: stockEndKey,
        now: today,
      });
      if (!forecast || forecast.state !== "ready" || !Array.isArray(forecast.predictedDays)) return;
      let projected = 0;
      const depletion = forecast.predictedDays.find((day) => {
        const amount = Number(day.value);
        if (!Number.isFinite(amount) || amount < 0) return false;
        projected += amount;
        return projected >= physical;
      });
      if (!depletion) return;
      push(alerts, {
        type: "Projected stock depletion",
        title: "Projected stock depletion — " + displayName(group.branch) + " (" + group.product + ")",
        description: "The seven-day IMS sold-quantity projection reaches the latest physical count of " + numberFormat.format(physical) + " units by " + depletion.date + ".",
        branch: group.branch,
        product: group.product,
        severity: "Review",
        severityClass: "badge-orange",
        tone: "orange",
        action: "Review the sold-quantity history and physical stock count in IMS.",
        linkText: "Review inventory records",
      }, row);
    });

    const tankGroups = new Map();
    tankRows.forEach((row) => {
      if (filters.branch && normalized(row.branch) !== normalized(filters.branch)) return;
      const date = dateOf(row);
      if (!date || date > todayKey || (range && !inRange(range, date))) return;
      const branch = String(row.branch || "").trim();
      const released = quantity(row.empties_released);
      const returned = quantity(row.empties_returned);
      if (!branch || released === null || returned === null) {
        notices.add("Some empty-tank checks are unavailable because release or return quantities are missing or invalid.");
        return;
      }
      const key = normalized(branch);
      if (!tankGroups.has(key)) tankGroups.set(key, { branch, released: 0, returned: 0, rows: [] });
      const group = tankGroups.get(key);
      group.released += released;
      group.returned += returned;
      group.rows.push(row);
    });

    tankGroups.forEach((group) => {
      const outstanding = Math.round((group.released - group.returned) * 100) / 100;
      if (outstanding < 0) {
        notices.add("Some empty-tank balances are unavailable because returns exceed recorded releases in IMS.");
        return;
      }
      if (!outstanding) return;
      const row = latest(group.rows);
      push(alerts, {
        type: "Outstanding empty tanks",
        title: "Outstanding empty tanks — " + displayName(group.branch),
        description: numberFormat.format(group.released) + " empties released; " + numberFormat.format(group.returned) + " returned; " + numberFormat.format(outstanding) + " remain outstanding.",
        branch: group.branch,
        product: "",
        severity: "Review",
        severityClass: "badge-orange",
        tone: "orange",
        action: "Follow up the outstanding tank return in IMS.",
        linkText: "Review tank movements",
      }, row);
    });

    alerts.sort((a, b) => b.date.localeCompare(a.date) || a.type.localeCompare(b.type) || a.branch.localeCompare(b.branch));
    return { alerts, notices: Array.from(notices) };
  }

  async function list(options) {
    const data = window.Data;
    if (!data || data.mode !== "supabase" || !data.client) throw new Error("Live Dashboard alerts require the Apuya DSS database.");
    await data.ready;
    if (!data.user) throw new Error("Your DSS session expired. Sign in again, then retry.");
    if (window.Access && !window.Access.can("kpi_dashboard")) throw new Error("Your account cannot access Dashboard alerts.");
    const opts = options || {};
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayKey = dayKey(today);
    const range = opts.range || null;
    const role = String(data.user.role || "").toLowerCase();
    const branch = role === "branch_manager" ? data.user.branch : opts.branch;
    const [inventoryRows, tankRows] = await Promise.all([
      data.ims.loadInventoryEntries(),
      data.ims.loadTankTransactions(),
    ]);
    return derive(inventoryRows, tankRows, { branch, range, today, todayKey });
  }

  const api = { derive, list };
  window.ApuyaDashboardAlerts = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
