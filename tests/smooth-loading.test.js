const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const PUBLIC_JS = path.join(PUBLIC, "js");
const PUBLIC_CSS = path.join(PUBLIC, "css");

function makeDomNode(tag) {
  const attrs = new Map();
  const classSet = new Set();
  const children = [];
  const node = {
    tagName: tag.toUpperCase(),
    textContent: "",
    innerHTML: "",
    style: {},
    colSpan: 1,
    children,
    get rows() { return children; },
    get cells() { return children; },
    get className() { return Array.from(classSet).join(" "); },
    set className(val) {
      classSet.clear();
      String(val || "").split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
    },
    classList: {
      add: (...names) => names.forEach((n) => classSet.add(n)),
      remove: (...names) => names.forEach((n) => classSet.delete(n)),
      contains: (n) => classSet.has(n),
    },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    appendChild(child) {
      if (child && child.tagName === "#FRAGMENT") {
        children.push(...child.children);
      } else {
        children.push(child);
      }
      return child;
    },
    prepend(child) {
      if (child && child.tagName === "#FRAGMENT") {
        children.unshift(...child.children);
      } else {
        children.unshift(child);
      }
    },
    replaceChildren(...items) {
      children.length = 0;
      items.forEach((item) => node.appendChild(item));
    },
    remove() {},
    querySelector(selector) {
      const classes = selector.split(",").map((s) => s.trim().replace(/^\./, ""));
      return children.find((c) => classes.some((cls) => c.classList && c.classList.contains(cls))) || null;
    },
    querySelectorAll(selector) {
      const classes = selector.split(",").map((s) => s.trim().replace(/^\./, ""));
      return children.filter((c) => classes.some((cls) => c.classList && c.classList.contains(cls)));
    },
  };
  return node;
}

test("portal.css defines seamless shimmer, reveal animation, refreshing state, card/chart skeletons, and reduced-motion rules", () => {
  const css = fs.readFileSync(path.join(PUBLIC_CSS, "portal.css"), "utf8");
  assert.match(css, /@keyframes apuya-skeleton-sweep\s*\{\s*from\s*\{\s*background-position:200% 0;\s*\}\s*to\s*\{\s*background-position:-200% 0;\s*\}\s*\}/);
  assert.match(css, /@keyframes apuya-content-reveal/);
  assert.match(css, /\.apuya-reveal\s*\{/);
  assert.match(css, /\.apuya-is-refreshing\s*\{/);
  assert.match(css, /\.apuya-skeleton-card\s*\{/);
  assert.match(css, /\.apuya-chart-loading\s*\{/);
  assert.match(css, /\.kpi-card\.is-loading \.kpi-value/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.apuya-reveal/);
});

test("all 6 main DSS HTML pages load updated smooth-loading portal.css and portal.js cache-busters", () => {
  for (const page of [
    "dashboard.html",
    "strategic-analytics.html",
    "ims-integration.html",
    "inventory-tanks.html",
    "reports-management.html",
    "user-security.html",
  ]) {
    const html = fs.readFileSync(path.join(PUBLIC, page), "utf8");
    assert.ok(html.includes("css/portal.css?v=20261208-reports-polish-v1"), page + " missing updated portal.css");
    assert.ok(html.includes("js/portal.js?v=20261208-reports-polish-v1"), page + " missing updated portal.js");
  }
});

test("Portal.beginTableLoad renders immediate skeletons on empty table, keeps live rows refreshing without wipe, and reveals on finish", () => {
  const portalSrc = fs.readFileSync(path.join(PUBLIC_JS, "portal.js"), "utf8");
  const document = {
    body: makeDomNode("body"),
    createElement: (tag) => makeDomNode(tag),
    createDocumentFragment: () => makeDomNode("#FRAGMENT"),
    createTextNode: (text) => ({ textContent: text }),
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  const sandbox = {
    window: {},
    document,
    console,
    Array,
    Number,
    String,
    Boolean,
    Math,
    WeakMap,
    Map,
    Set,
    Promise,
    Date,
    setTimeout: (fn) => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { pathname: "/dashboard.html", href: "http://localhost:3000/dashboard.html" },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(portalSrc, sandbox);

  const Portal = sandbox.window.Portal;
  assert.ok(Portal && typeof Portal.beginTableLoad === "function");
  assert.equal(typeof Portal.renderSkeletonCards, "function");
  assert.equal(typeof Portal.clearSkeletonCards, "function");
  assert.equal(typeof Portal.reveal, "function");

  // 1. Empty table -> immediate skeleton rows (0ms delay)
  const tbody = makeDomNode("tbody");
  const handle = Portal.beginTableLoad(tbody, 5, "Loading rows", { rows: 4 });
  assert.equal(tbody.getAttribute("aria-busy"), "true");
  assert.equal(tbody.rows.length, 4);
  assert.equal(tbody.rows[0].classList.contains("apuya-table-loading-row"), true);
  assert.equal(tbody.rows[0].cells.length, 5);

  // 2. Finish load -> clears busy & applies .apuya-reveal
  const realRow = makeDomNode("tr");
  realRow.appendChild(makeDomNode("td"));
  realRow.appendChild(makeDomNode("td"));
  tbody.replaceChildren(realRow);
  handle.finish();
  assert.equal(tbody.getAttribute("aria-busy"), "false");
  assert.equal(tbody.classList.contains("apuya-reveal"), true);

  // 3. Reloading when live rows exist -> non-destructive .apuya-is-refreshing (does NOT wipe rows)
  const refreshHandle = Portal.beginTableLoad(tbody, 5, "Refreshing rows");
  assert.equal(tbody.rows.length, 1);
  assert.equal(tbody.rows[0], realRow);
  assert.equal(tbody.classList.contains("apuya-is-refreshing"), true);
  refreshHandle.finish();
  assert.equal(tbody.classList.contains("apuya-is-refreshing"), false);
  assert.equal(tbody.classList.contains("apuya-reveal"), true);

  // 4. Card skeletons -> renders 3 .apuya-skeleton-card items & clears cleanly
  const panel = makeDomNode("div");
  Portal.renderSkeletonCards(panel, 3, "Loading cards");
  assert.equal(panel.getAttribute("aria-busy"), "true");
  assert.equal(panel.querySelectorAll(".apuya-skeleton-card").length, 3);
  Portal.clearSkeletonCards(panel);
  assert.equal(panel.getAttribute("aria-busy"), "false");
  assert.equal(panel.classList.contains("apuya-reveal"), true);
});

test("notification panel includes accessible #notificationClose button and matching portal.css styles", () => {
  const portalSrc = fs.readFileSync(path.join(PUBLIC_JS, "portal.js"), "utf8");
  const css = fs.readFileSync(path.join(PUBLIC_CSS, "portal.css"), "utf8");
  assert.match(portalSrc, /id="notificationClose"[^>]*aria-label="Close notifications"/);
  assert.match(portalSrc, /closeBtn\.addEventListener\("click"[\s\S]*?panel\.hidden\s*=\s*true;[\s\S]*?aria-expanded",\s*"false"/);
  assert.match(css, /\.notification-header-actions\s*\{/);
  assert.match(css, /\.notification-close\s*\{/);
});
