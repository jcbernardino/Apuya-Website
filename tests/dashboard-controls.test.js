const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PUBLIC_JS = path.join(PUBLIC_DIR, "js");

function makeNode(tag, attrsInit = {}) {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const classSet = new Set();

  const node = {
    tagName: tag,
    textContent: "",
    innerHTML: "",
    dataset: {},
    children,
    classList: {
      add: (...names) => names.forEach((n) => classSet.add(n)),
      remove: (...names) => names.forEach((n) => classSet.delete(n)),
      contains: (n) => classSet.has(n),
      toggle(name, force) {
        if (force === undefined) {
          if (classSet.has(name)) classSet.delete(name);
          else classSet.add(name);
        } else if (force) {
          classSet.add(name);
        } else {
          classSet.delete(name);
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
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, event = {}) {
      return Promise.all((listeners.get(type) || []).map((fn) => fn(event)));
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  };

  Object.entries(attrsInit).forEach(([k, v]) => node.setAttribute(k, v));
  return node;
}

test("dashboard-alert-model preserves INC and JPANG branch labels via ApuyaImsCatalog and filters by date range", () => {
  const windowObj = { Data: { ims: { forecastDemand: () => ({ state: "insufficient" }) } } };
  const ctx = vm.createContext({
    window: windowObj,
    Intl, Date, Math, Map, Set, Number, String, Array, Object, RegExp, Error,
  });
  ctx.globalThis = ctx;
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "ims-catalog.js"), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "dashboard-alert-model.js"), "utf8"), ctx);

  const tanks = [
    { source_record_id: "t1", branch: "INC", entry_date: "2026-12-04", source_event_at: "2026-12-04T10:00:00Z", empties_released: 20, empties_returned: 18 },
    { source_record_id: "t2", branch: "JPANG", entry_date: "2026-11-20", source_event_at: "2026-11-20T10:00:00Z", empties_released: 15, empties_returned: 10 },
  ];
  const today = new Date(2026, 11, 7);

  const allRes = windowObj.ApuyaDashboardAlerts.derive([], tanks, { today, todayKey: "2026-12-07" });
  const labels = Array.from(allRes.alerts, (a) => a.branchLabel).sort();
  assert.deepEqual(labels, ["INC", "JPANG"]);

  const weekRes = windowObj.ApuyaDashboardAlerts.derive([], tanks, {
    today,
    todayKey: "2026-12-07",
    range: { start: new Date(2026, 11, 1), end: new Date(2026, 11, 7) },
  });
  assert.equal(weekRes.alerts.length, 1);
  assert.equal(weekRes.alerts[0].branchLabel, "INC");
});

test("dashboard.html marks Branch Performance Snapshot as filter-managed and configures all 4 full-screen toggles without native title", () => {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, "dashboard.html"), "utf8");

  assert.match(html, /id="branchSnapshotScroll"[^>]*data-filter-managed="dashboard-ims-sold"/);
  assert.match(html, /id="branchTableScroll"[^>]*data-filter-managed="dashboard-ims-sold"/);

  const expectedTargets = [
    "branchSnapshotCard",
    "branchTableCard",
    "alerts",
    "alertSummaryCard",
  ];
  expectedTargets.forEach((target) => {
    const pattern = new RegExp(`data-fullscreen-target="${target}"[\\s\\S]*?</button>`);
    const match = html.match(pattern);
    assert.ok(match, `Missing fullscreen toggle button for ${target}`);
    assert.match(match[0], /data-tooltip="View full screen"/);
    assert.doesNotMatch(match[0], /\btitle="/);
  });
});

test("dashboard.js full-screen toggles handle native fullscreen, fallback .is-fullscreen, Escape exit, and single data-tooltip across all 4 panels", async () => {
  const cards = new Map();
  const buttons = [];
  const ids = ["branchSnapshotCard", "branchTableCard", "alerts", "alertSummaryCard"];

  ids.forEach((id) => {
    const card = makeNode("section", { id, class: "dash-fullscreen-card" });
    const title = makeNode("h3");
    title.textContent = id;
    card.querySelector = () => title;
    cards.set(id, card);

    const btn = makeNode("button", { class: "dash-view-btn", title: "legacy" });
    btn.dataset.fullscreenTarget = id;
    buttons.push(btn);
  });

  const body = makeNode("body");
  const docListeners = new Map();
  let fullscreenEl = null;

  const documentObj = {
    body,
    get fullscreenElement() { return fullscreenEl; },
    fullscreenEnabled: true,
    exitFullscreen: async () => {
      fullscreenEl = null;
      (docListeners.get("fullscreenchange") || []).forEach((fn) => fn());
    },
    getElementById: (id) => cards.get(id) || null,
    querySelectorAll: (sel) => (sel === "[data-fullscreen-target]" ? buttons : []),
    querySelector: () => null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {},
  };

  cards.get("alertSummaryCard").requestFullscreen = async () => {
    fullscreenEl = cards.get("alertSummaryCard");
    (docListeners.get("fullscreenchange") || []).forEach((fn) => fn());
  };
  // Simulate embedded webview silent no-op on branchSnapshotCard
  cards.get("branchSnapshotCard").requestFullscreen = async () => {};

  const windowObj = {
    location: { hash: "" },
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };

  const ctx = vm.createContext({
    window: windowObj,
    document: documentObj,
    console, Date, Intl, Math, Map, Set, Number, String, Array, Object, RegExp, Error, Promise,
  });
  ctx.globalThis = ctx;
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "dashboard.js"), "utf8"), ctx, { filename: "dashboard.js" });

  // Trigger DOMContentLoaded to initialize fullscreen toggles
  (docListeners.get("DOMContentLoaded") || []).forEach((fn) => fn());

  buttons.forEach((btn) => {
    assert.equal(btn.getAttribute("title"), null);
    assert.equal(btn.dataset.tooltip, "View full screen");
    assert.equal(btn.getAttribute("aria-pressed"), "false");
    assert.match(btn.innerHTML, /M8 3H3v5/);
  });

  // Native fullscreen enter & exit on Alert Summary Table (buttons[3])
  await buttons[3].dispatch("click");
  assert.equal(fullscreenEl, cards.get("alertSummaryCard"));
  assert.equal(buttons[3].getAttribute("title"), null);
  assert.equal(buttons[3].dataset.tooltip, "Exit full screen");
  assert.equal(buttons[3].getAttribute("aria-pressed"), "true");
  assert.match(buttons[3].innerHTML, /M3 8h5V3/);

  await buttons[3].dispatch("click");
  assert.equal(fullscreenEl, null);
  assert.equal(buttons[3].dataset.tooltip, "View full screen");
  assert.equal(buttons[3].getAttribute("aria-pressed"), "false");

  // Silent requestFullscreen fallback on Branch Performance Snapshot (buttons[0]) + Escape exit
  await buttons[0].dispatch("click");
  assert.equal(cards.get("branchSnapshotCard").classList.contains("is-fullscreen"), true);
  assert.equal(body.classList.contains("dashboard-fullscreen-open"), true);
  assert.equal(buttons[0].dataset.tooltip, "Exit full screen");
  assert.equal(buttons[0].getAttribute("aria-pressed"), "true");

  (docListeners.get("keydown") || []).forEach((fn) => fn({ key: "Escape" }));
  assert.equal(cards.get("branchSnapshotCard").classList.contains("is-fullscreen"), false);
  assert.equal(body.classList.contains("dashboard-fullscreen-open"), false);
  assert.equal(buttons[0].dataset.tooltip, "View full screen");
  assert.equal(buttons[0].getAttribute("aria-pressed"), "false");
});

test("dashboard.css fits Alert Summary Table within card width without horizontal scroll on desktop", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "public", "css", "dashboard.css"), "utf8");
  assert.match(css, /\.summary-scroll\s*\{[^}]*overflow-x:\s*hidden;/);
  assert.match(css, /\.summary-scroll\s+\.data-table\s*\{[^}]*min-width:\s*0;[^}]*table-layout:\s*fixed;/);
  assert.match(css, /\.summary-scroll\s+\.data-table\s+tbody\s+td\s*\{[^}]*white-space:\s*normal;/);
});
