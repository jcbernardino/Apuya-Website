const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const PUBLIC_JS = path.join(PUBLIC, "js");

function makeNode(tag) {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const classSet = new Set();

  const node = {
    tagName: tag,
    textContent: "",
    innerHTML: "",
    hidden: false,
    disabled: false,
    value: "",
    dataset: {},
    children,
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
    appendChild(child) {
      children.push(child);
      return child;
    },
    replaceChildren(...items) {
      children.length = 0;
      children.push(...items);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, event) {
      (listeners.get(type) || []).forEach((fn) => fn(event || { type }));
    },
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return null;
    },
  };
  return node;
}

test("pre-public cleanup: make-owner.js requires OWNER_EMAIL/CLI arg and data.js removes personal demo email", () => {
  const makeOwnerSrc = fs.readFileSync(path.join(ROOT, "make-owner.js"), "utf8");
  assert.doesNotMatch(makeOwnerSrc, /jcbernardinoxd@gmail\.com/i);

  const env = Object.assign({}, process.env);
  delete env.OWNER_EMAIL;
  delete env.OWNER_NAME;
  const run = spawnSync(process.execPath, [path.join(ROOT, "make-owner.js")], {
    cwd: ROOT,
    env,
    encoding: "utf8",
  });
  assert.equal(run.status, 1);
  assert.match(run.stdout + run.stderr, /OWNER_EMAIL/);

  const dataSrc = fs.readFileSync(path.join(PUBLIC_JS, "data.js"), "utf8");
  assert.doesNotMatch(dataSrc, /businessowneracc1@gmail\.com/i);

  const gitignoreSrc = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
  assert.match(gitignoreSrc, /^\.playwright-cli\/$/m);
});

test("strategic-analytics.html configures managed filter groups, search-empty markers, and 5 full-screen toggles without native title", () => {
  const html = fs.readFileSync(path.join(PUBLIC, "strategic-analytics.html"), "utf8");

  for (const managed of [
    'data-filter-managed="analytics-forecast"',
    'data-filter-managed="analytics-clusters"',
    'data-filter-managed="analytics-deliveries"',
    'data-filter-managed="analytics-recommendations"',
  ]) {
    assert.ok(html.includes(managed), "Missing " + managed);
  }

  for (const noteId of ["forecastNoMatch", "clusterNoMatch", "deliveryNoMatch", "recommendationsNoMatch"]) {
    const tagMatch = html.match(new RegExp(`<p[^>]*id="${noteId}"[^>]*>`));
    assert.ok(tagMatch, "Missing empty note #" + noteId);
    assert.match(tagMatch[0], /data-search-empty/, "#" + noteId + " must declare data-search-empty");
  }

  for (const btnId of [
    "forecastFullscreenBtn",
    "clusterTableFullscreenBtn",
    "clusterMapFullscreen",
    "deliveryListFullscreenBtn",
    "recommendationsFullscreenBtn",
  ]) {
    const tagMatch = html.match(new RegExp(`<button[^>]*id="${btnId}"[^>]*>`));
    assert.ok(tagMatch, "Missing button #" + btnId);
    assert.match(tagMatch[0], /data-tooltip="View full screen"/, "#" + btnId + " must use data-tooltip");
    assert.doesNotMatch(tagMatch[0], /\btitle=/, "#" + btnId + " must not have native title attribute");
  }
});

test("analytics.js defines normalizedBranchName and selectedAnalyticsForecastRange handles week and custom ranges", () => {
  const dateRangeEl = makeNode("select");
  const documentObj = {
    getElementById: (id) => (id === "dateRange" ? dateRangeEl : null),
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createTextNode: (text) => ({ textContent: String(text) }),
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  const windowObj = {
    addEventListener() {},
    removeEventListener() {},
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    location: { protocol: "https:", hash: "" },
  };
  const context = vm.createContext({
    window: windowObj,
    document: documentObj,
    console, Date, Intl, Math, Map, Set, Number, String, Array, Object, RegExp, Error,
  });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "ims-catalog.js"), "utf8"), context, { filename: "ims-catalog.js" });
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "analytics.js"), "utf8"), context, { filename: "analytics.js" });

  assert.equal(typeof context.normalizedBranchName, "function");
  assert.equal(context.normalizedBranchName("SAN_FELIPE"), context.normalizedBranchName("San Felipe"));
  assert.equal(context.normalizedBranchName("INC"), context.normalizedBranchName("inc"));

  dateRangeEl.value = "today";
  const todayRange = context.selectedAnalyticsForecastRange();
  assert.equal(todayRange.startDate, todayRange.endDate);

  dateRangeEl.value = "";
  vm.runInContext('analyticsFilterState.date = "week";', context);
  const weekRange = context.selectedAnalyticsForecastRange();
  assert.ok(weekRange.startDate <= weekRange.endDate);
  const startDay = new Date(weekRange.startDate + "T12:00:00").getDay();
  assert.equal(startDay, 1, "This Week must start on Monday");

  dateRangeEl.value = "custom-applied";
  vm.runInContext('analyticsCustomForecastRange = { start: new Date(2026, 11, 1), end: new Date(2026, 11, 7) };', context);
  const customRange = context.selectedAnalyticsForecastRange();
  assert.deepEqual({ startDate: customRange.startDate, endDate: customRange.endDate }, {
    startDate: "2026-12-01",
    endDate: "2026-12-07",
  });
});

test("initAnalyticsFullscreenToggles and bindAnalyticsFullscreenToggle handle native, fallback, Escape, and onSync callback", async () => {
  const body = makeNode("body");
  const elements = {
    clusterTableCard: makeNode("section"),
    clusterTableFullscreenBtn: makeNode("button"),
    deliveryListCard: makeNode("section"),
    deliveryListFullscreenBtn: makeNode("button"),
    recommendationsCard: makeNode("section"),
    recommendationsFullscreenBtn: makeNode("button"),
    clusterMapCard: makeNode("section"),
    clusterMapFullscreen: makeNode("button"),
  };
  elements.clusterMapFullscreen.setAttribute("title", "legacy");
  const docListeners = new Map();
  let fullscreenEl = null;

  const documentObj = {
    body,
    get fullscreenElement() { return fullscreenEl; },
    exitFullscreen: async () => {
      fullscreenEl = null;
      (docListeners.get("fullscreenchange") || []).forEach((fn) => fn());
    },
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createTextNode: (text) => ({ textContent: String(text) }),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => (
      Object.values(elements).find((el) => el.classList && el.classList.contains("is-fullscreen")) || null
    ),
  };

  const context = vm.createContext({
    window: { addEventListener() {}, removeEventListener() {}, setInterval, clearInterval, setTimeout, clearTimeout, location: { protocol: "https:", hash: "" } },
    document: documentObj,
    console, Date, Intl, Math, Map, Set, Number, String, Array, Object, RegExp, Error,
  });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "analytics.js"), "utf8"), context, { filename: "analytics.js" });

  context.initAnalyticsFullscreenToggles();

  // Silent-resolve fallback + Escape on Cluster Table
  elements.clusterTableCard.requestFullscreen = async () => {};
  const clusterBtn = elements.clusterTableFullscreenBtn;
  assert.equal(clusterBtn.getAttribute("title"), null);
  assert.equal(clusterBtn.dataset.tooltip, "View full screen");

  const clusterClick = new Promise((resolve) => {
    clusterBtn.dispatch("click");
    setTimeout(resolve, 20);
  });
  await clusterClick;
  assert.equal(elements.clusterTableCard.classList.contains("is-fullscreen"), true);
  assert.equal(body.classList.contains("analytics-fullscreen-open"), true);
  assert.equal(clusterBtn.dataset.tooltip, "Exit full screen");

  (docListeners.get("keydown") || []).forEach((fn) => fn({ key: "Escape" }));
  assert.equal(elements.clusterTableCard.classList.contains("is-fullscreen"), false);
  assert.equal(body.classList.contains("analytics-fullscreen-open"), false);
  assert.equal(clusterBtn.dataset.tooltip, "View full screen");

  // Map fullscreen binding invokes onSync and strips legacy title
  let mapSyncCalls = 0;
  elements.clusterMapCard.requestFullscreen = async () => { throw new Error("blocked"); };
  const mapHandle = context.bindAnalyticsFullscreenToggle({
    card: elements.clusterMapCard,
    button: elements.clusterMapFullscreen,
    openLabel: "Open map in full screen",
    exitLabel: "Exit full screen",
    bodyClass: "analytics-fullscreen-open",
    onSync: () => { mapSyncCalls += 1; },
  });
  assert.equal(elements.clusterMapFullscreen.getAttribute("title"), null);
  assert.equal(elements.clusterMapFullscreen.dataset.tooltip, "View full screen");
  assert.equal(mapSyncCalls, 1);

  await mapHandle.handleClick();
  assert.equal(elements.clusterMapCard.classList.contains("is-fullscreen"), true);
  assert.equal(elements.clusterMapFullscreen.dataset.tooltip, "Exit full screen");
  assert.equal(mapSyncCalls, 2);

  await mapHandle.handleClick();
  assert.equal(elements.clusterMapCard.classList.contains("is-fullscreen"), false);
  assert.equal(elements.clusterMapFullscreen.dataset.tooltip, "View full screen");
  assert.equal(mapSyncCalls, 3);
});

test("portal.js search prefers [data-search-empty] and deliveries.js uses delegated vehicles control", () => {
  const portalSrc = fs.readFileSync(path.join(PUBLIC_JS, "portal.js"), "utf8");
  assert.match(portalSrc, /querySelector\("\[data-search-empty\]"\)\s*\|\|\s*group\.querySelector\("\.empty-note"\)/);

  const deliveriesSrc = fs.readFileSync(path.join(PUBLIC_JS, "deliveries.js"), "utf8");
  assert.match(deliveriesSrc, /apuya:cluster-map-controls-ready/);
  assert.match(deliveriesSrc, /apuya:ims-refresh/);
  assert.match(deliveriesSrc, /closest\('\[data-act="vehicles"\]'\)/);
});

test("filters.css layers .apuya-filter-root above card headers and filters.js counts visible managed records", () => {
  const filtersCss = fs.readFileSync(path.join(PUBLIC, "css", "filters.css"), "utf8");
  const rootBlock = filtersCss.match(/\.apuya-filter-root\s*\{[^}]*\}/);
  assert.ok(rootBlock, "Missing .apuya-filter-root rule");
  const zMatch = rootBlock[0].match(/z-index:\s*(\d+)/);
  assert.ok(zMatch, "Missing z-index on .apuya-filter-root");
  const z = Number(zMatch[1]);
  assert.ok(z > 8 && z < 10, "Expected .apuya-filter-root z-index=9 (above KPI hover 8 & headers 3, below topbar 10), got " + z);
  assert.match(filtersCss, /@media\s*\(min-width:\s*721px\)\s+and\s+\(max-width:\s*1024px\)[\s\S]*\.toolbar-filters[\s\S]*flex-wrap:\s*nowrap/);

  const filtersJs = fs.readFileSync(path.join(PUBLIC_JS, "filters.js"), "utf8");
  assert.match(filtersJs, /\[data-filter-managed\] \[data-filter-item\]/);
  assert.match(filtersJs, /id="apuyaBranch"/);
  assert.doesNotMatch(filtersJs, /id="apuyaDateRange"/, "filters.js must not duplicate the toolbar Date Range select");
  assert.doesNotMatch(filtersJs, /id="apuyaFilterPanel"/, "filters.js should render inline Branch select without redundant popup panel");
  const dispatchIdx = filtersJs.indexOf('new CustomEvent("apuya:filters-applied"');
  const countIdx = filtersJs.indexOf("updateMessageCount(records)");
  assert.ok(dispatchIdx > 0 && countIdx > dispatchIdx, "filters.js must update visible count after dispatching apuya:filters-applied");
});

test("data.js marks zero-stock forecast rows Critical before checking insufficient forecast history", () => {
  const dataSrc = fs.readFileSync(path.join(PUBLIC_JS, "data.js"), "utf8");
  const statusBlockMatch = dataSrc.match(/let status;[\s\S]*?else status = \{ label: "Good", tone: "green" \};/);
  assert.ok(statusBlockMatch, "Missing forecast status decision block in data.js");
  const block = statusBlockMatch[0];
  const zeroStockIdx = block.indexOf('group.currentStock !== null && group.currentStock <= 0');
  const criticalIdx = block.indexOf('{ label: "Critical", tone: "red" }', zeroStockIdx);
  const collectingIdx = block.indexOf('model.state !== "ready"');
  assert.ok(zeroStockIdx > 0, "Expected explicit non-null <= 0 stock check");
  assert.ok(criticalIdx > zeroStockIdx, "Expected zero-stock branch to return Critical (red)");
  assert.ok(collectingIdx > criticalIdx, "Zero-stock Critical check must precede model.state !== ready (Collecting data)");
});

test("cluster map uses Leaflet divIcon pins with distinct colors and does not collapse Leaflet overlay SVGs", () => {
  const css = fs.readFileSync(path.join(PUBLIC, "css", "analytics.css"), "utf8");
  assert.doesNotMatch(css, /\.map-panel\s+svg\s*\{/, "Unscoped .map-panel svg collapses Leaflet overlay SVG markers");
  assert.match(css, /\.map-panel\s*>\s*svg\s*\{/);
  assert.match(css, /\.cluster-pin-dot\s*\{/);
  assert.match(css, /\.cluster-pin-dot\.is-selected/);
  assert.match(css, /\.cluster-pin-dot\.is-dimmed/);

  const js = fs.readFileSync(path.join(PUBLIC_JS, "analytics.js"), "utf8");
  assert.match(js, /window\.L\.divIcon\(\{\s*className:\s*"cluster-pin-icon"/);
  assert.match(js, /class="cluster-pin-dot"/);
  assert.match(js, /const groupColors = \["#007f79", "#e07a16", "#2563eb", "#9333ea", "#dc2626"\];/);
  assert.match(js, /#clusterMap \.cluster-pin-dot\[data-cluster\]/);
});
