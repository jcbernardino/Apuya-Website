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

  assert.match(html, /<link rel="icon" href="assets\/images\/apuya-logo-dss\.svg"/);
  for (const asset of [
    "css/reports.css?v=20261207-reports-audit-v1",
    "css/filters.css?v=20261207-filter-layer-v1",
    "js/data.js?v=20261207-inventory-audit-v1",
    "js/portal.js?v=20261207-smooth-loading-v1",
    "js/reports.js?v=20261207-smooth-loading-v1",
    "js/filters.js?v=20261207-filter-layer-v1",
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
});

test("reports.js formats integer projections, normalizes branch filtering, debounces realtime, and toggles fullscreen cleanly", async () => {
  const catalogSrc = fs.readFileSync(path.join(PUBLIC_JS, "ims-catalog.js"), "utf8");
  const reportsSrc = fs.readFileSync(path.join(PUBLIC_JS, "reports.js"), "utf8");

  assert.match(reportsSrc, /apuya:filters-applied/);
  assert.match(reportsSrc, /scheduleLiveRefresh/);
  assert.match(reportsSrc, /visibilitychange/);
  assert.match(reportsSrc, /window\.clearTimeout\(liveDebounce\)/);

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
});
