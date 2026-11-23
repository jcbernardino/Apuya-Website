// APUYA: DSS - Reports & Management.
// Inventory, tank and trip reports use the live data (Supabase, or this browser in demo mode).
// Sales and forecast figures are sample data until the IMS sales feed is connected.

(function () {
  "use strict";

  const BRANCHES = ["Daet", "Basud", "San Lorenzo Ruiz", "San Roque", "Magang", "Pambuhan", "Alawihao"];
  const peso = (n) => "\u20B1" + Math.round(n).toLocaleString("en-US");
  const num = (n) => Number(n).toLocaleString("en-US");

  // ---- sample figures (weekly) ----
  const FORECAST = [
    { range: "May 7-13", product: "11kg", predicted: 1820, actual: 1791 },
    { range: "May 7-13", product: "11kg", predicted: 1820, actual: 1791 },
    { range: "May 7-13", product: "5kg", predicted: 2100, actual: 2044 },
    { range: "May 7-13", product: "50kg", predicted: 280, actual: 260 },
    { range: "May 7-13", product: "50kg", predicted: 280, actual: 260 },
  ];
  const SALES = [
    { branch: "Daet", weekly: 420000, util: 94 },
    { branch: "Basud", weekly: 310000, util: 81 },
    { branch: "San Lorenzo Ruiz", weekly: 280000, util: 75 },
    { branch: "San Roque", weekly: 140000, util: 58 },
    { branch: "Magang", weekly: 90000, util: 41 },
  ];
  const RANGE_FACTOR = { today: 1 / 7, week: 1, month: 52 / 12, year: 52 };
  const RANGE_LABEL = { today: "Today", week: "This Week", month: "This Month", year: "This Year" };
  const MAX_CUSTOM_RANGE_DAYS = 365;
  const DAY_MS = 86400000;
  const TYPE_LABEL = {
    sales: "Sales Summary",
    inventory: "Inventory Status",
    tanks: "Tank Assets",
    trips: "Trip & Logistics",
    forecast: "Forecast Accuracy",
  };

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

  function forecastRow(r) {
    const v = ((r.actual - r.predicted) / r.predicted) * 100;
    const score = 100 - Math.abs(v);
    return { variance: v, score: score };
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

  /* ---------------- top tables ---------------- */
  function renderForecastTable() {
    const body = document.getElementById("forecastBody");
    FORECAST.forEach((r) => {
      const f = forecastRow(r);
      const tr = el("tr");
      tr.setAttribute("data-filter-item", "");
      const varCell = el("td", Math.abs(f.variance) > 5 ? "tone-orange" : "tone-green", (f.variance > 0 ? "+" : "") + f.variance.toFixed(1) + "%");
      const scoreCell = el("td", f.score < 95 ? "tone-orange" : "tone-green", f.score.toFixed(1) + "%");
      [el("td", null, r.range), el("td", null, r.product), el("td", null, num(r.predicted)), el("td", null, num(r.actual)), varCell, scoreCell].forEach((c) => tr.appendChild(c));
      body.appendChild(tr);
    });
  }

  function renderBranchTable() {
    const body = document.getElementById("branchBody");
    SALES.slice()
      .sort((a, b) => b.weekly - a.weekly)
      .forEach((r, i) => {
        const tr = el("tr");
        tr.setAttribute("data-filter-item", "");
        const compact = "\u20B1" + Math.round(r.weekly / 1000) + "K";
        [el("td", null, r.branch), el("td", null, compact), el("td", null, r.util + "%"), el("td", "strong", "#" + (i + 1))].forEach((c) => tr.appendChild(c));
        body.appendChild(tr);
      });
  }

  /* ---------------- report builders ---------------- */
  async function build(type, range, branch, customPeriod) {
    const all = branch === "All Branch";
    const matchesPlace = (name) => String(name).toLowerCase().includes(branch.toLowerCase());

    if (type === "sales") {
      const factor = range === "custom" ? customPeriod.days / 7 : RANGE_FACTOR[range];
      const rows = SALES.filter((r) => all || r.branch === branch).map((r) => ({ branch: r.branch, sales: r.weekly * factor, util: r.util }));
      rows.sort((a, b) => b.sales - a.sales);
      const total = rows.reduce((s, r) => s + r.sales, 0);
      return {
        columns: ["Rank", "Branch", "Sales", "Share of Total", "Stock Util."],
        rows: rows
          .map((r, i) => ["#" + (i + 1), r.branch, peso(r.sales), total ? ((r.sales / total) * 100).toFixed(1) + "%" : "0%", r.util + "%"])
          .concat(rows.length ? [["", "Total", peso(total), "100%", ""]] : []),
        note: range === "custom"
          ? "Sales figures are sample data scaled from a weekly baseline across the selected dates; they are not historical IMS records."
          : "Sales figures are sample data until the IMS sales feed is connected.",
        usesRange: true,
      };
    }

    if (type === "forecast") {
      return {
        columns: ["Date Range", "Product", "Predicted", "Actual", "Variance", "Score"],
        rows: FORECAST.map((r) => {
          const f = forecastRow(r);
          return [r.range, r.product, num(r.predicted), num(r.actual), (f.variance > 0 ? "+" : "") + f.variance.toFixed(1) + "%", f.score.toFixed(1) + "%"];
        }),
        note: "Forecast figures are sample data and cover all branches; they are not historically filtered by the selected dates.",
        usesRange: false,
        ignoresBranch: true,
      };
    }

    if (type === "inventory") {
      const data = (await Data.inventory.list()).filter((r) => all || r.branch === branch);
      return {
        columns: ["Product", "Branch", "Batch #", "Beginning", "Additional", "Remaining (IMS)", "Physical Count", "Variance", "Safety Level", "Status"],
        rows: data.map((r) => [r.product, r.branch, r.batchNumber || "--", num(r.beginning), num(r.additional), num(r.remaining), r.physicalCount == null ? "--" : num(r.physicalCount), inventoryVariance(r), num(r.safety), stockStatus(r)]),
        note: "Uses the inventory records and variance process from Inventory & Tank Monitoring. Variance is physical count minus Remaining (IMS); records without a physical count are marked Not counted. This is a current snapshot, so the date range does not change it.",
      };
    }

    if (type === "tanks") {
      const labels = { full: "Full", empty: "Empty", defective: "Defective" };
      const data = (await Data.tanks.list()).filter((t) => all || t.location === branch);
      return {
        columns: ["Tank ID", "Size", "Status", "Location", "Last Updated"],
        rows: data.map((t) => [t.id, t.size, labels[t.status], t.location, new Date(t.updated).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })]),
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
        st[t.status].label,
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
      // PDF: the browser's print dialog, limited to the report. Choose "Save as PDF".
      document.title = "APUYA-" + rep.type + "-report";
      document.body.classList.add("print-report");
      const done = () => {
        document.body.classList.remove("print-report");
        document.title = "APUYA: DSS - Reports & Management";
        window.removeEventListener("afterprint", done);
      };
      window.addEventListener("afterprint", done);
      window.print();
    }
  }

  /* ---------------- heat map ---------------- */
  function renderHeat() {
    const grid = document.getElementById("heatGrid");
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const days = ["Sun", "Sat", "Fri", "Thur", "Wed", "Tue", "Mon"];
    const dayNames = ["Sunday", "Saturday", "Friday", "Thursday", "Wednesday", "Tuesday", "Monday"];
    const LEVELS = [
      { cls: "hm-low", label: "Low" },
      { cls: "hm-med", label: "Medium" },
      { cls: "hm-peak", label: "Peak" },
    ];
    const peakByMonth = new Array(12).fill(0);
    const peakByDay = new Array(7).fill(0);
    const lowByDay = new Array(7).fill(0);

    days.forEach((d, di) => {
      grid.appendChild(el("div", "heat-day", d));
      months.forEach((m, mi) => {
        const score = ((mi + 3) * 17 + (di + 5) * 31 + ((mi * di) % 5) * 13) % 10;
        const lvl = score < 4 ? 0 : score < 7 ? 1 : 2;
        if (lvl === 0) lowByDay[di] += 1;
        if (lvl === 2) {
          peakByDay[di] += 1;
          peakByMonth[mi] += 1;
        }
        const cell = el("div", "hm " + LEVELS[lvl].cls);
        cell.title = d + ", " + m + ": " + LEVELS[lvl].label;
        grid.appendChild(cell);
      });
    });

    grid.appendChild(el("div"));
    months.forEach((m) => grid.appendChild(el("div", "heat-month", m)));

    const maxPeaks = Math.max(...peakByDay);
    const peakLeaders = dayNames.filter((_, index) => peakByDay[index] === maxPeaks);
    const maxLows = Math.max(...lowByDay);
    const lowLeaders = dayNames.filter((_, index) => lowByDay[index] === maxLows);
    const fewestPeakDays = Math.min(...peakByMonth);
    const lowMonths = months.filter((_, index) => peakByMonth[index] === fewestPeakDays);
    const peakVerb = peakLeaders.length === 1 ? "shows" : "show";
    const lowVerb = lowLeaders.length === 1 ? "shows" : "show";
    grid.setAttribute(
      "aria-label",
      "Peak sales heat map by weekday and month. " + peakLeaders.join(" and ") + " " + peakVerb + " the most peak activity."
    );
    document.getElementById("heatInsight").textContent =
      peakLeaders.join(" and ") + " " + peakVerb + " the most Peak activity (" + maxPeaks + " of 12 months, " + (maxPeaks / 12 * 100).toFixed(1) + "%). " +
      lowLeaders.join(" and ") + " " + lowVerb + " the most Low activity (" + maxLows + " of 12 months). " +
      lowMonths.join(" and ") + " have the fewest Peak days (" + fewestPeakDays + " of 7). This heat map uses sample values, not live IMS sales data.";
  }

  /* ---------------- boot ---------------- */
  document.addEventListener("DOMContentLoaded", async () => {
    renderForecastTable();
    renderBranchTable();
    renderHeat();

    const branchSel = document.getElementById("rpBranch");
    ["All Branch"].concat(BRANCHES).forEach((b) => branchSel.appendChild(new Option(b, b)));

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
      if (!sharedDateRange) {
        setStatus("The date range calendar is unavailable. Refresh the page and try again.", "error");
        return;
      }
      sharedDateRange.value = "custom";
      sharedDateRange.dispatchEvent(new Event("change", { bubbles: true }));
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
        label: start === end ? formatDateValue(start) : formatDateValue(start) + " – " + formatDateValue(end),
      };
    }

    syncCustomRangeVisibility();
    datePickerToggle.addEventListener("click", openReportDatePicker);
    document.addEventListener("daterange:change", (event) => {
      const { start, end } = event.detail || {};
      if (rangeSel.value !== "custom" || !start || !end) return;
      customStartDate = localDateValue(start);
      customEndDate = localDateValue(end);
      syncCustomRangeLabel();
      refreshPreviewState();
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
        rep.rangeLabel = customPeriod ? customPeriod.label : RANGE_LABEL[range];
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
      formatSel.value = "";
      refreshPreviewState();
      setStatus("Selections cleared. Choose a report type, date range, and branch to start again.", "info");
    });

    genBtn.addEventListener("click", generateReport);

    exportBtn.addEventListener("click", () => {
      try {
        exportCurrent();
        const message = formatSel.value === "pdf"
          ? "Print dialog opened. Choose Save as PDF to complete the export."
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
})();
