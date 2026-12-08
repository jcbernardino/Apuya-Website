const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PUBLIC_JS = path.join(__dirname, "..", "public", "js");

function makeNode(tag) {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const classSet = new Set();

  const node = {
    tagName: tag,
    textContent: "",
    children,
    classList: {
      add: (...names) => names.forEach((n) => classSet.add(n)),
      remove: (...names) => names.forEach((n) => classSet.delete(n)),
      contains: (n) => classSet.has(n),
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
    querySelectorAll(selector) {
      const classes = selector.split(".").filter(Boolean);
      const matches = [];
      const walk = (el) => {
        for (const child of el.children || []) {
          if (classes.every((c) => child.classList && child.classList.contains(c))) {
            matches.push(child);
          }
          walk(child);
        }
      };
      walk(node);
      return matches;
    },
    querySelector(selector) {
      return node.querySelectorAll(selector)[0] || null;
    },
    remove() {},
  };
  return node;
}

function loadDataModule() {
  const root = {
    hasAttribute: () => false,
    classList: { add() {}, remove() {}, contains: () => false },
  };
  const windowObj = {
    APUYA_CONFIG: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  const context = vm.createContext({
    window: windowObj,
    document: {
      documentElement: root,
      addEventListener() {},
      querySelector: () => null,
      getElementById: () => null,
      createElement: (tag) => makeNode(tag),
    },
    console,
    Date,
    Intl,
    Math,
    Map,
    Set,
    WeakMap,
    Promise,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Error,
    URL,
    Event: function Event(type) { this.type = type; },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
  });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "ims-catalog.js"), "utf8"), context, { filename: "ims-catalog.js" });
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "data.js"), "utf8"), context, { filename: "data.js" });
  return windowObj.Data;
}

function loadAnalyticsRenderChart() {
  const host = makeNode("div");
  const detail = makeNode("p");
  const elements = { demandChart: host, chartPointDetail: detail };
  const documentObj = {
    getElementById: (id) => elements[id] || null,
    createElementNS: (_ns, tag) => makeNode(tag),
    createElement: (tag) => makeNode(tag),
    createTextNode: (text) => ({ textContent: String(text), children: [] }),
    addEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  const windowObj = {
    addEventListener() {},
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    location: { protocol: "https:", hash: "" },
  };
  const context = vm.createContext({
    window: windowObj,
    document: documentObj,
    console,
    Date,
    Intl,
    Math,
    Map,
    Set,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Error,
  });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "analytics.js"), "utf8"), context, { filename: "analytics.js" });
  return { renderChart: context.renderChart, host, detail };
}

function buildForecastPayload(observations) {
  const chartDateKeys = [
    "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07",
    "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14",
  ];
  const chartLabels = [
    "Dec 1", "Dec 2", "Dec 3", "Dec 4", "Dec 5", "Dec 6", "Today",
    "Dec 8", "Dec 9", "Dec 10", "Dec 11", "Dec 12", "Dec 13", "Dec 14",
  ];
  return {
    chartDateKeys,
    chartLabels,
    chartSeries: {
      all: {
        state: "ready",
        historyDays: observations.length,
        predictedToday: 150,
        trend: 2.5,
        observations,
        predictedDays: [
          { date: "2026-12-08", value: 152.5 },
          { date: "2026-12-09", value: 155 },
          { date: "2026-12-10", value: 157.5 },
          { date: "2026-12-11", value: 160 },
          { date: "2026-12-12", value: 162.5 },
          { date: "2026-12-13", value: 165 },
          { date: "2026-12-14", value: 167.5 },
        ],
      },
      branches: [],
    },
  };
}

test("forecastLiveDemand computes Dec 8-14 forecast from continuous Dec 1-7 actuals and normalizes SAN_FELIPE", () => {
  const Data = loadDataModule();
  const soldByDay = [
    ["2026-12-01", 11],
    ["2026-12-02", 8],
    ["2026-12-03", 10],
    ["2026-12-04", 7],
    ["2026-12-05", 10],
    ["2026-12-06", 9],
    ["2026-12-07", 10],
  ];
  const records = soldByDay.map(([entry_date, sold]) => ({
    branch: "SAN_FELIPE",
    record_data: { branch_name: "SAN_FELIPE", product: "T-GASUL", entry_date, sold },
  }));

  const result = Data.ims.forecastDemand(records, {
    branch: "San Felipe",
    startDate: "2026-12-01",
    endDate: "2026-12-07",
    now: new Date(2026, 11, 7, 12, 0, 0),
  });

  assert.equal(result.state, "ready");
  assert.equal(result.observations.length, 7);
  assert.equal(result.endDate, "2026-12-07");
  assert.deepEqual(
    result.predictedDays.map((p) => p.date),
    ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"]
  );
  assert.ok(result.total > 0);
});

test("renderChart renders continuous Actual Dec 1-Today and Forecast Dec 8-14 with zero bridge dots when Dec 6-7 exist", () => {
  const { renderChart, host, detail } = loadAnalyticsRenderChart();
  const forecast = buildForecastPayload([
    { date: "2026-12-01", value: 134 },
    { date: "2026-12-02", value: 131 },
    { date: "2026-12-03", value: 133 },
    { date: "2026-12-04", value: 135 },
    { date: "2026-12-05", value: 148 },
    { date: "2026-12-06", value: 143 },
    { date: "2026-12-07", value: 149 },
  ]);

  renderChart("all", forecast);

  const svg = host.children[0];
  const points = svg.querySelectorAll(".ch-point");
  const actualDots = points.filter((p) => p.getAttribute("aria-label").startsWith("Actual demand:"));
  const estimatedDots = points.filter((p) => p.getAttribute("aria-label").startsWith("Estimated demand:"));
  const forecastDots = points.filter((p) => p.getAttribute("aria-label").startsWith("Forecast demand:"));

  assert.equal(actualDots.length, 7);
  assert.equal(estimatedDots.length, 0);
  assert.equal(forecastDots.length, 7);
  assert.equal(detail.textContent, "");

  const actualPath = svg.querySelector(".ch-actual").getAttribute("d");
  const forecastPath = svg.querySelector(".ch-forecast").getAttribute("d");
  const actualCoords = actualPath.split(/[ML]/).map((s) => s.trim()).filter(Boolean);
  const forecastCoords = forecastPath.split(/[ML]/).map((s) => s.trim()).filter(Boolean);
  assert.equal(actualCoords[actualCoords.length - 1], forecastCoords[0]);

  // Centered peak callouts + straight vertical connectors + zero card overlap
  const connectors = svg.querySelectorAll(".ch-peak-connector");
  const cards = svg.querySelectorAll(".ch-peak-card");
  assert.equal(connectors.length, 2);
  assert.equal(cards.length, 2);
  connectors.forEach((conn) => {
    const match = conn.getAttribute("d").match(/^M([\d.-]+)\s+([\d.-]+)\s+L([\d.-]+)\s+([\d.-]+)$/);
    assert.ok(match, "Connector should be a straight line path: " + conn.getAttribute("d"));
    assert.equal(match[1], match[3], "Peak connector stem must align straight vertically with its peak dot");
  });
  const [c1, c2] = cards.map((card) => ({
    x: Number(card.getAttribute("x")),
    y: Number(card.getAttribute("y")),
    w: Number(card.getAttribute("width")),
    h: Number(card.getAttribute("height")),
  })).sort((a, b) => a.x - b.x);
  const overlaps = c1.x + c1.w > c2.x && Math.abs(c1.y - c2.y) < c1.h;
  assert.equal(overlaps, false, "Actual and Forecast peak callout cards must not overlap");
  // Neither peak card should cover any rendered data point dot
  for (const card of [c1, c2]) {
    for (const pt of points) {
      const px = Number(pt.getAttribute("cx"));
      const py = Number(pt.getAttribute("cy"));
      const covered = px >= card.x - 4 && px <= card.x + card.w + 4 && py >= card.y - 4 && py <= card.y + card.h + 4;
      assert.equal(covered, false, `Peak card (${card.x},${card.y}) must not cover data point (${px},${py})`);
    }
  }
});

test("renderChart bridges missing Dec 6-7 with Estimated points, sold-quantities copy, and no duplicate Today vertex", () => {
  const { renderChart, host, detail } = loadAnalyticsRenderChart();
  const forecast = buildForecastPayload([
    { date: "2026-12-01", value: 134 },
    { date: "2026-12-02", value: 131 },
    { date: "2026-12-03", value: 133 },
    { date: "2026-12-04", value: 135 },
    { date: "2026-12-05", value: 148 },
  ]);

  renderChart("all", forecast);

  const svg = host.children[0];
  const points = svg.querySelectorAll(".ch-point");
  const actualDots = points.filter((p) => p.getAttribute("aria-label").startsWith("Actual demand:"));
  const estimatedDots = points.filter((p) => p.getAttribute("aria-label").startsWith("Estimated demand:"));
  const forecastDots = points.filter((p) => p.getAttribute("aria-label").startsWith("Forecast demand:"));

  assert.equal(actualDots.length, 5);
  assert.equal(estimatedDots.length, 2);
  assert.equal(forecastDots.length, 7);
  assert.match(detail.textContent, /recorded sold quantities/i);
  assert.doesNotMatch(detail.textContent, /recorded sales/i);

  const forecastPath = svg.querySelector(".ch-forecast").getAttribute("d");
  const forecastCoords = forecastPath.split(/[ML]/).map((s) => s.trim()).filter(Boolean);
  // Dec 5 anchor + Dec 6 est + Today est + Dec 8..14 (7 future points) = 10 unique vertices.
  assert.equal(forecastCoords.length, 10);
  for (let i = 1; i < forecastCoords.length; i += 1) {
    assert.notEqual(forecastCoords[i], forecastCoords[i - 1], "forecast path must not duplicate consecutive vertices");
  }
});

test("initDemandForecastFullscreen toggles expand/exit icons, tooltips, and Escape fallback cleanly", async () => {
  const card = makeNode("section");
  const button = makeNode("button");
  const body = makeNode("body");
  button.dataset = {};
  button.setAttribute("title", "legacy");
  button.innerHTML = "";
  const docListeners = new Map();
  const btnListeners = new Map();
  button.addEventListener = (type, fn) => {
    if (!btnListeners.has(type)) btnListeners.set(type, []);
    btnListeners.get(type).push(fn);
  };
  body.classList.toggle = (name, force) => {
    if (force === undefined) {
      if (body.classList.contains(name)) body.classList.remove(name);
      else body.classList.add(name);
    } else if (force) {
      body.classList.add(name);
    } else {
      body.classList.remove(name);
    }
  };

  let fullscreenEl = null;
  const documentObj = {
    body,
    get fullscreenElement() { return fullscreenEl; },
    exitFullscreen: async () => {
      fullscreenEl = null;
      (docListeners.get("fullscreenchange") || []).forEach((fn) => fn());
    },
    getElementById: (id) => (id === "forecastCard" ? card : id === "forecastFullscreenBtn" ? button : null),
    createElementNS: (_ns, tag) => makeNode(tag),
    createElement: (tag) => makeNode(tag),
    createTextNode: (text) => ({ textContent: String(text), children: [] }),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  card.requestFullscreen = async () => {
    fullscreenEl = card;
    (docListeners.get("fullscreenchange") || []).forEach((fn) => fn());
  };

  const context = vm.createContext({
    window: { addEventListener() {}, setInterval, clearInterval, setTimeout, clearTimeout, location: { protocol: "https:", hash: "" } },
    document: documentObj,
    console, Date, Intl, Math, Map, Set, Number, String, Array, Object, RegExp, Error,
  });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "analytics.js"), "utf8"), context, { filename: "analytics.js" });

  context.initDemandForecastFullscreen();
  assert.equal(button.getAttribute("title"), null);
  assert.equal(button.dataset.tooltip, "View full screen");
  assert.equal(button.getAttribute("aria-pressed"), "false");
  assert.match(button.innerHTML, /M8 3H3v5/);

  // Native Fullscreen enter & exit
  const click = btnListeners.get("click")[0];
  await click();
  assert.equal(fullscreenEl, card);
  assert.equal(button.getAttribute("title"), null);
  assert.equal(button.dataset.tooltip, "Exit full screen");
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.match(button.innerHTML, /M3 8h5V3/);

  await click();
  assert.equal(fullscreenEl, null);
  assert.equal(button.getAttribute("title"), null);
  assert.equal(button.dataset.tooltip, "View full screen");
  assert.equal(button.getAttribute("aria-pressed"), "false");

  // Fallback mode when native requestFullscreen rejects + Escape exit
  card.requestFullscreen = async () => { throw new Error("blocked"); };
  await click();
  assert.equal(card.classList.contains("is-fullscreen"), true);
  assert.equal(body.classList.contains("forecast-fullscreen-open"), true);
  assert.equal(button.dataset.tooltip, "Exit full screen");
  assert.equal(button.getAttribute("aria-pressed"), "true");

  (docListeners.get("keydown") || []).forEach((fn) => fn({ key: "Escape" }));
  assert.equal(card.classList.contains("is-fullscreen"), false);
  assert.equal(body.classList.contains("forecast-fullscreen-open"), false);
  assert.equal(button.dataset.tooltip, "View full screen");
  assert.equal(button.getAttribute("aria-pressed"), "false");

  // Fallback mode when requestFullscreen resolves silently without setting document.fullscreenElement
  card.requestFullscreen = async () => {};
  await click();
  assert.equal(card.classList.contains("is-fullscreen"), true);
  assert.equal(button.dataset.tooltip, "Exit full screen");
  assert.equal(button.getAttribute("aria-pressed"), "true");

  await click();
  assert.equal(card.classList.contains("is-fullscreen"), false);
  assert.equal(button.dataset.tooltip, "View full screen");
  assert.equal(button.getAttribute("aria-pressed"), "false");
});
