const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const PUBLIC_JS = path.join(PUBLIC, "js");
const PUBLIC_CSS = path.join(PUBLIC, "css");

function makeNode(tag) {
  const attrs = new Map();
  const listeners = new Map();
  const classSet = new Set();

  return {
    tagName: tag,
    textContent: "",
    innerHTML: "",
    hidden: false,
    dataset: {},
    classList: {
      add: (...names) => names.forEach((n) => classSet.add(n)),
      remove: (...names) => names.forEach((n) => classSet.delete(n)),
      contains: (n) => classSet.has(n),
      toggle: (n, force) => {
        if (force === undefined) {
          if (classSet.has(n)) classSet.delete(n);
          else classSet.add(n);
        } else if (force) {
          classSet.add(n);
        } else {
          classSet.delete(n);
        }
      },
    },
    setAttribute(name, value) {
      const str = String(value);
      attrs.set(name, str);
      if (name === "class") {
        classSet.clear();
        str.split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      }
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners.has(type)) return;
      listeners.set(type, listeners.get(type).filter((item) => item !== fn));
    },
    dispatch(type, event) {
      (listeners.get(type) || []).forEach((fn) => fn(event || { type }));
    },
  };
}

test("reports-management.html adds favicon, updated cache-busters, managed filter containers, search-empty notes, and 3 fullscreen buttons without title", () => {
  const html = fs.readFileSync(path.join(PUBLIC, "reports-management.html"), "utf8");

  assert.match(html, /<link rel="icon" href="assets\/images\/apuya-favicon\.png"/);
  for (const asset of [
    "css/portal.css?v=20261208-reports-polish-v1",
    "css/reports.css?v=20261208-reports-filter-v2",
    "css/filters.css?v=20261208-inline-toolbar-v2",
    "js/data.js?v=20261208-polish-v1",
    "js/portal.js?v=20261208-reports-polish-v1",
    "js/reports.js?v=20261209-pdf-inventory-v1",
    "js/filters.js?v=20261208-inline-toolbar-v1",
  ]) {
    assert.ok(html.includes(asset), "Missing updated asset " + asset);
  }

  assert.doesNotMatch(html, /data-filter-group\s+data-filter-managed/);
  assert.ok(html.includes('data-filter-managed="reports-live-forecast"'));
  assert.ok(html.includes('data-filter-managed="reports-live-items"'));

  for (const noteId of ["reportForecastEmpty", "reportBranchEmpty"]) {
    const match = html.match(new RegExp(`<p[^>]*id="${noteId}"[^>]*>`));
    assert.ok(match, "Missing empty note #" + noteId);
    assert.match(match[0], /data-search-empty/, "#" + noteId + " must declare data-search-empty");
  }

  assert.ok(html.includes('id="forecastProjectedCol"'));
  assert.ok(html.includes('id="forecastFilterBadge"'));
  assert.ok(html.includes('id="branchFilterBadge"'));

  for (const btnId of ["reportForecastFullscreenBtn", "reportBranchFullscreenBtn", "reportExportFullscreenBtn"]) {
    const match = html.match(new RegExp(`<button[^>]*id="${btnId}"[^>]*>`));
    assert.ok(match, "Missing fullscreen button #" + btnId);
    assert.match(match[0], /data-tooltip="View full screen"/, "#" + btnId + " must declare data-tooltip");
    assert.doesNotMatch(match[0], /\btitle=/, "#" + btnId + " must not declare native title");
  }
});

test("reports.css layers brand-teal tooltips above sticky thead and supports fullscreen fallback", () => {
  const css = fs.readFileSync(path.join(PUBLIC_CSS, "reports.css"), "utf8");
  assert.match(css, /linear-gradient\(135deg,\s*var\(--teal-1\),\s*var\(--teal-2\)\)/);
  assert.match(css, /\.reports-scroll-wrap thead th,[\s\S]*?z-index:\s*2;/);
  assert.match(css, /\.reports-card-heading,[\s\S]*?z-index:\s*3;/);
  assert.match(css, /body\.reports-fullscreen-open/);
  assert.match(css, /\.fm-field \.select:disabled\s*\{[^}]*background-color:\s*#eef4f3;/);
  assert.match(css, /\.reports-filter-pill\s*\{/);

  const portalCss = fs.readFileSync(path.join(PUBLIC_CSS, "portal.css"), "utf8");
  assert.match(portalCss, /\.select::picker-icon\s*\{\s*display:\s*none;\s*\}/);
  assert.match(portalCss, /\.range-overlay\s*\{[^}]*z-index:\s*100000;/);
  assert.match(portalCss, /\.range-card\s*\{[^}]*z-index:\s*100001;/);
});

test("reports.js formats integer projections, normalizes branch filtering, debounces realtime, and toggles fullscreen cleanly", async () => {
  const catalogSrc = fs.readFileSync(path.join(PUBLIC_JS, "ims-catalog.js"), "utf8");
  const reportsSrc = fs.readFileSync(path.join(PUBLIC_JS, "reports.js"), "utf8");

  assert.match(reportsSrc, /apuya:filters-applied/);
  assert.match(reportsSrc, /scheduleLiveRefresh/);
  assert.match(reportsSrc, /visibilitychange/);
  assert.match(reportsSrc, /window\.clearTimeout\(liveDebounce\)/);
  assert.match(reportsSrc, /Portal\.openDateRangePicker/);
  assert.doesNotMatch(reportsSrc, /sharedDateRange\.value\s*=\s*"custom"/);

  const docListeners = new Map();
  const body = makeNode("BODY");
  let activeFallbackTarget = null;
  const document = {
    body,
    fullscreenElement: null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners.has(type)) return;
      docListeners.set(type, docListeners.get(type).filter((item) => item !== fn));
    },
    querySelector(selector) {
      if (selector.includes("is-fullscreen")) {
        return activeFallbackTarget && activeFallbackTarget.classList.contains("is-fullscreen") ? activeFallbackTarget : null;
      }
      return null;
    },
  };

  const sandbox = {
    window: {},
    document,
    console,
    Date,
    Math,
    Number,
    String,
    Array,
    Map,
    Set,
    Promise,
    Intl,
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(catalogSrc, sandbox);
  vm.runInContext(reportsSrc, sandbox);

  const api = sandbox.window.ApuyaReports;
  assert.ok(api, "window.ApuyaReports should be exported");

  // 1. Projected demand ceiling integer formatting
  assert.equal(api.formatProjectedDemand(69.12), "70");
  assert.equal(api.formatProjectedDemand(0), "0");
  assert.equal(api.formatProjectedDemand(-5), "0");
  assert.equal(api.formatProjectedDemand("bad"), "Insufficient history");

  // 2. periodBounds
  for (const key of ["today", "week", "7d", "30d", "month", "year"]) {
    const b = api.periodBounds(key);
    assert.ok(b && b.start <= b.end, "Invalid bounds for " + key);
  }

  // 3. filterSoldRows normalizes branch aliases (e.g., SAN_FELIPE <-> San Felipe, Daet (Main) <-> Daet)
  const rows = [
    { branch: "SAN_FELIPE", entry_date: "2026-12-06", sold: 12 },
    { branch: "Daet (Main)", entry_date: "2026-12-06", sold: 8 },
  ];
  const filtered = api.filterSoldRows(rows, { start: "2026-12-01", end: "2026-12-07" }, "San Felipe");
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].branch, "SAN_FELIPE");
  const daetFiltered = api.filterSoldRows(rows, { start: "2026-12-01", end: "2026-12-07" }, "Daet");
  assert.equal(daetFiltered.length, 1);
  assert.equal(daetFiltered[0].branch, "Daet (Main)");

  // 4. Fullscreen fallback + Escape + single data-tooltip
  const target = makeNode("SECTION");
  activeFallbackTarget = target;
  target.requestFullscreen = async () => { throw new Error("blocked"); };
  const btn = makeNode("BUTTON");
  btn.setAttribute("title", "legacy");

  const handle = api.bindReportsFullscreenToggle({
    target,
    button: btn,
    openLabel: "Open demand forecast in full screen",
    exitLabel: "Exit demand forecast full screen",
  });
  assert.equal(btn.getAttribute("title"), null);
  assert.equal(btn.dataset.tooltip, "View full screen");

  await handle.handleClick();
  assert.equal(target.classList.contains("is-fullscreen"), true);
  assert.equal(body.classList.contains("reports-fullscreen-open"), true);
  assert.equal(btn.dataset.tooltip, "Exit full screen");

  (docListeners.get("keydown") || []).forEach((fn) => fn({ key: "Escape" }));
  assert.equal(target.classList.contains("is-fullscreen"), false);
  assert.equal(body.classList.contains("reports-fullscreen-open"), false);
  assert.equal(btn.dataset.tooltip, "View full screen");

  handle.destroy();

  // 5. buildInventoryReportRows falls back to latest live IMS snapshot when manual records are empty
  const imsFallback = api.buildInventoryReportRows([], [
    { branch: "SAN_FELIPE", product: "TOWN GRIPO", entry_date: "2026-12-06", source_event_at: "2026-12-06T08:00:00Z", beginning_stock: 10, added_stock: 2, refill_stock: 3, actual_count: 5, safety_threshold: 20 },
    { branch: "SAN_FELIPE", product: "TOWN GRIPO", entry_date: "2026-12-07", source_event_at: "2026-12-07T08:00:00Z", beginning_stock: 5, added_stock: 1, refill_stock: 2, actual_count: 0, safety_threshold: 20 },
    { branch: "Daet", product: "T-GASUL", entry_date: "2026-12-07", source_event_at: "2026-12-07T09:00:00Z", beginning_stock: 100, added_stock: 10, refill_stock: 5, actual_count: 15, safety_threshold: 20 },
    { branch: "Basud", product: "T-GASUL", entry_date: "2026-12-07", source_event_at: "2026-12-07T09:00:00Z", beginning_stock: 200, added_stock: 0, refill_stock: 0, actual_count: 180 },
  ], "All Branch");
  assert.equal(imsFallback.source, "ims");
  assert.equal(imsFallback.rows.length, 3);
  const sanFelipeRow = imsFallback.rows.find((r) => r[1] === "SAN_FELIPE");
  assert.deepEqual(Array.from(sanFelipeRow), ["TOWN GRIPO", "SAN_FELIPE", "IMS-20261207", "5", "3", "0", "0", "Matched 0", "20", "Critical"]);
  const daetRow = imsFallback.rows.find((r) => r[1] === "Daet");
  assert.deepEqual(Array.from(daetRow), ["T-GASUL", "Daet", "IMS-20261207", "100", "15", "15", "15", "Matched 0", "20", "Watch"]);
  const basudRow = imsFallback.rows.find((r) => r[1] === "Basud");
  assert.deepEqual(Array.from(basudRow), ["T-GASUL", "Basud", "IMS-20261207", "200", "0", "180", "180", "Matched 0", "50", "Good"]);

  // IMS variance calculation when sold/movement fields are present
  const varianceFallback = api.buildInventoryReportRows([], [
    { branch: "Daet", product: "T-GASUL", entry_date: "2026-12-08", beginning_stock: 100, added_stock: 0, refill_stock: 0, full_in: 0, full_out: 0, sold: 20, defective: 0, actual_count: 75, safety_threshold: 20 },
  ], "All Branch");
  assert.deepEqual(Array.from(varianceFallback.rows[0]), ["T-GASUL", "Daet", "IMS-20261208", "100", "0", "80", "75", "Shortage \u22125", "20", "Good"]);

  // Branch filter on IMS fallback normalizes aliases
  const filteredFallback = api.buildInventoryReportRows([], [
    { branch: "SAN_FELIPE", product: "TOWN GRIPO", entry_date: "2026-12-07", actual_count: 0, safety_threshold: 20 },
    { branch: "Daet", product: "T-GASUL", entry_date: "2026-12-07", actual_count: 120, safety_threshold: 20 },
  ], "San Felipe");
  assert.equal(filteredFallback.rows.length, 1);
  assert.equal(filteredFallback.rows[0][1], "SAN_FELIPE");

  // Manual records take precedence when present
  const manualBuilt = api.buildInventoryReportRows([
    { product: "11kg", branch: "Daet", batchNumber: "B-1", beginning: 50, additional: 10, remaining: 40, physicalCount: 38, safety: 20 },
  ], [
    { branch: "Basud", product: "T-GASUL", entry_date: "2026-12-07", actual_count: 180 },
  ], "All Branch");
  assert.equal(manualBuilt.source, "manual");
  assert.equal(manualBuilt.rows.length, 1);
  assert.equal(manualBuilt.rows[0][2], "B-1");

  // 6. Dynamic forecast horizon & demand scaling by active date filter
  assert.deepEqual(
    { days: api.resolveForecastHorizon("", null).days, heading: api.resolveForecastHorizon("", null).heading, colLabel: api.resolveForecastHorizon("", null).colLabel },
    { days: 7, heading: "Demand Forecast", colLabel: "Projected (7d)" }
  );
  assert.deepEqual(
    { days: api.resolveForecastHorizon("today", null).days, heading: api.resolveForecastHorizon("today", null).heading, colLabel: api.resolveForecastHorizon("today", null).colLabel },
    { days: 1, heading: "Demand Forecast", colLabel: "Projected (1d)" }
  );
  assert.deepEqual(
    { days: api.resolveForecastHorizon("30d", null).days, heading: api.resolveForecastHorizon("30d", null).heading, colLabel: api.resolveForecastHorizon("30d", null).colLabel },
    { days: 30, heading: "Demand Forecast", colLabel: "Projected (30d)" }
  );
  const customHorizon = api.resolveForecastHorizon("custom-applied", { start: "2026-12-01", end: "2026-12-10" });
  assert.equal(customHorizon.days, 10);
  assert.equal(customHorizon.heading, "Demand Forecast");
  assert.equal(customHorizon.colLabel, "Projected (10d)");

  const sampleRow = { forecastDemand7: 70, forecastDaily: [12, 11, 10, 10, 9, 9, 9] };
  assert.equal(api.projectDemandForHorizon(sampleRow, 1), 12);
  assert.equal(api.projectDemandForHorizon(sampleRow, 7), 70);
  assert.equal(api.projectDemandForHorizon(sampleRow, 30), 300);
  assert.equal(api.projectDemandForHorizon({ forecastDemand7: null }, 30), null);
});
