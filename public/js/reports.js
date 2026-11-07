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
  const TYPE_LABEL = {
    sales: "Sales Summary",
    inventory: "Inventory Status",
    tanks: "Tank Assets",
    trips: "Trip & Logistics",
    forecast: "Forecast Accuracy",
  };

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
  async function build(type, range, branch) {
    const all = branch === "All Branch";
    const matchesPlace = (name) => String(name).toLowerCase().includes(branch.toLowerCase());

    if (type === "sales") {
      const factor = RANGE_FACTOR[range];
      const rows = SALES.filter((r) => all || r.branch === branch).map((r) => ({ branch: r.branch, sales: r.weekly * factor, util: r.util }));
      rows.sort((a, b) => b.sales - a.sales);
      const total = rows.reduce((s, r) => s + r.sales, 0);
      return {
        columns: ["Rank", "Branch", "Sales", "Share of Total", "Stock Util."],
        rows: rows
          .map((r, i) => ["#" + (i + 1), r.branch, peso(r.sales), total ? ((r.sales / total) * 100).toFixed(1) + "%" : "0%", r.util + "%"])
          .concat(rows.length ? [["", "Total", peso(total), "100%", ""]] : []),
        note: "Sales figures are sample data until the IMS sales feed is connected.",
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
        note: "Forecast figures are sample data and cover all branches.",
        usesRange: false,
        ignoresBranch: true,
      };
    }

    if (type === "inventory") {
      const data = (await Data.inventory.list()).filter((r) => all || r.branch === branch);
      return {
        columns: ["Product", "Branch", "Beginning", "Additional", "Remaining", "Safety Level", "Status"],
        rows: data.map((r) => [r.product, r.branch, num(r.beginning), num(r.additional), num(r.remaining), num(r.safety), stockStatus(r)]),
        note: "Current stock snapshot. The date range does not change this report.",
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
    add("Date range", rep.usesRange ? rep.rangeLabel : "Not applicable");
    add("Branch", rep.ignoresBranch ? "All Branch" : rep.branch);
    add("Generated", rep.generated);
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
    if (!current) return;
    const rep = current;
    const fmt = document.getElementById("rpFormat").value;
    Data.log("Exported " + rep.title + " as " + fmt.toUpperCase());

    if (fmt === "csv") {
      const lines = [
        ["APUYA: DSS - " + rep.title],
        ["Date range", rep.usesRange ? rep.rangeLabel : "Not applicable"],
        ["Branch", rep.ignoresBranch ? "All Branch" : rep.branch],
        ["Generated", rep.generated],
        [],
        rep.columns,
      ].concat(rep.rows);
      const text = lines.map((l) => l.map(csvCell).join(",")).join("\r\n");
      saveBlob("\uFEFF" + text, "text/csv;charset=utf-8", fileName("csv"));
      Portal.toast("CSV downloaded.");
    } else if (fmt === "xls") {
      const head = "<tr>" + rep.columns.map((c) => "<th style=\"background:#2db8af;color:#fff\">" + esc(c) + "</th>").join("") + "</tr>";
      const body = rep.rows.map((r) => "<tr>" + r.map((c) => "<td>" + esc(c) + "</td>").join("") + "</tr>").join("");
      const html =
        "<html><head><meta charset=\"utf-8\"></head><body>" +
        "<h3>APUYA: DSS - " + esc(rep.title) + "</h3>" +
        "<p>Date range: " + esc(rep.usesRange ? rep.rangeLabel : "Not applicable") + " | Branch: " + esc(rep.ignoresBranch ? "All Branch" : rep.branch) + " | Generated: " + esc(rep.generated) + "</p>" +
        "<table border=\"1\">" + head + body + "</table></body></html>";
      saveBlob(html, "application/vnd.ms-excel", fileName("xls"));
      Portal.toast("Excel file downloaded.");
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
    const LEVELS = [
      { cls: "hm-low", label: "Low" },
      { cls: "hm-med", label: "Medium" },
      { cls: "hm-peak", label: "Peak" },
    ];
    const peaks = new Array(12).fill(0);

    days.forEach((d, di) => {
      grid.appendChild(el("div", "heat-day", d));
      months.forEach((m, mi) => {
        const score = ((mi + 3) * 17 + (di + 5) * 31 + ((mi * di) % 5) * 13) % 10;
        const lvl = score < 4 ? 0 : score < 7 ? 1 : 2;
        if (lvl === 2) peaks[mi] += 1;
        const cell = el("div", "hm " + LEVELS[lvl].cls);
        cell.title = d + ", " + m + ": " + LEVELS[lvl].label;
        grid.appendChild(cell);
      });
    });

    grid.appendChild(el("div"));
    months.forEach((m) => grid.appendChild(el("div", "heat-month", m)));

    const best = peaks.indexOf(Math.max.apply(null, peaks));
    grid.setAttribute(
      "aria-label",
      "Peak sales heat map by weekday and month. " + months[best] + " has the most peak days (" + peaks[best] + " of 7)."
    );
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
    const fmtSel = document.getElementById("rpFormat");
    const genBtn = document.getElementById("generateBtn");
    const dlBtn = document.getElementById("downloadBtn");

    function syncDownloadLabel() {
      const label = { pdf: "Download PDF", xls: "Download Excel", csv: "Download CSV" }[fmtSel.value];
      dlBtn.textContent = label;
    }
    syncDownloadLabel();
    fmtSel.addEventListener("change", syncDownloadLabel);
    dlBtn.addEventListener("click", exportCurrent);

    // Changing any option invalidates the preview so the export always matches what's on screen.
    [typeSel, rangeSel, branchSel].forEach((s) =>
      s.addEventListener("change", () => {
        current = null;
        dlBtn.hidden = true;
        document.getElementById("reportDoc").hidden = true;
        document.getElementById("reportEmpty").hidden = false;
      })
    );

    await Data.ready; // signed-in check (Supabase mode)

    genBtn.addEventListener("click", async () => {
      const type = typeSel.value;
      const range = rangeSel.value;
      const branch = branchSel.value;
      genBtn.disabled = true;
      genBtn.textContent = "Generating\u2026";
      try {
        const rep = await build(type, range, branch);
        rep.type = type;
        rep.title = TYPE_LABEL[type] + " Report";
        rep.rangeLabel = RANGE_LABEL[range];
        rep.branch = branch;
        rep.generated = new Date().toLocaleString("en-US", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
        rep.by = who();
        current = rep;
        Data.log("Generated " + rep.title + " (" + rep.rangeLabel + ", " + rep.branch + ")");
        renderDoc(rep);
        dlBtn.hidden = false;
        const preview = document.getElementById("reportPreview");
        if (preview.scrollIntoView) preview.scrollIntoView({ behavior: "smooth", block: "nearest" });
        Portal.toast(rep.title + " generated. Use the download button to export it.");
      } catch (err) {
        console.error("[APUYA] report failed:", err);
        Portal.toast("Couldn't generate the report: " + (err && err.message ? err.message : "please try again"), 5200);
      } finally {
        genBtn.disabled = false;
        genBtn.textContent = "Generate Report";
      }
    });
  });
})();
