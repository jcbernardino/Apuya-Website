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
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    removeAttribute(name) { attrs.delete(name); },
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

test("user-security.html adds favicon, updated cache-busters, search-empty markers, and 2 fullscreen buttons without title", () => {
  const html = fs.readFileSync(path.join(PUBLIC, "user-security.html"), "utf8");

  assert.match(html, /<link rel="icon" href="assets\/images\/apuya-logo-dss\.svg"/);
  for (const asset of [
    "css/portal.css?v=20261208-reports-polish-v1",
    "css/security.css?v=20261208-ui-polish-v1",
    "js/data.js?v=20261208-polish-v1",
    "js/portal.js?v=20261208-reports-polish-v1",
    "js/security.js?v=20261207-security-audit-v1",
  ]) {
    assert.ok(html.includes(asset), "Missing updated asset " + asset);
  }

  for (const noteId of ["userEmpty", "logEmpty"]) {
    const match = html.match(new RegExp(`<p[^>]*id="${noteId}"[^>]*>`));
    assert.ok(match, "Missing empty note #" + noteId);
    assert.match(match[0], /data-search-empty/, "#" + noteId + " must declare data-search-empty");
  }

  for (const btnId of ["usersFullscreenBtn", "logFullscreenBtn"]) {
    const match = html.match(new RegExp(`<button[^>]*id="${btnId}"[^>]*>`));
    assert.ok(match, "Missing fullscreen button #" + btnId);
    assert.match(match[0], /data-tooltip="View full screen"/, "#" + btnId + " must declare data-tooltip");
    assert.doesNotMatch(match[0], /\btitle=/, "#" + btnId + " must not declare native title");
  }
});

test("security.css fixes stray syntax error before .role-card and layers tooltips above sticky thead", () => {
  const css = fs.readFileSync(path.join(PUBLIC_CSS, "security.css"), "utf8");
  assert.doesNotMatch(css, /to\s*\{\s*opacity:\s*1;\s*transform:\s*none;\s*\}/);
  assert.match(css, /\.role-card\s*\{\s*background:\s*var\(--card\);/);
  assert.match(css, /linear-gradient\(135deg,\s*var\(--teal-1\),\s*var\(--teal-2\)\)/);
  assert.match(css, /\.log-wrap thead th,[\s\S]*?z-index:\s*2;/);
  assert.match(css, /\.sec-fullscreen-section \.section-head\s*\{[\s\S]*?z-index:\s*3;/);
  assert.match(css, /body\.sec-fullscreen-open/);
  assert.match(css, /\.role-select::picker-icon\s*\{\s*display:\s*none;\s*\}/);
  assert.match(css, /\.log-filter-field select::picker-icon\s*\{\s*display:\s*none;\s*\}/);
  assert.match(css, /scrollbar-gutter:\s*stable;/);
  assert.match(css, /\.log-wrap \.data-table tbody td:nth-child\(3\)\s*\{[^}]*white-space:\s*normal;/);

  const profileCss = fs.readFileSync(path.join(PUBLIC_CSS, "profile.css"), "utf8");
  assert.match(profileCss, /\.profile-topbar-logo\s*\{[^}]*background:\s*rgba\(255,\s*255,\s*255,\s*0\.94\);/);
});

test("security.js computes log date bounds, syncs topbar filters, cleans up realtime on pagehide, and toggles fullscreen cleanly", async () => {
  const catalogSrc = fs.readFileSync(path.join(PUBLIC_JS, "ims-catalog.js"), "utf8");
  const securitySrc = fs.readFileSync(path.join(PUBLIC_JS, "security.js"), "utf8");

  assert.match(securitySrc, /getElementById\("dateRange"\)/);
  assert.match(securitySrc, /getElementById\("pageSearch"\)/);
  assert.match(securitySrc, /apuya:ims-refresh/);
  assert.match(securitySrc, /window\.addEventListener\("pagehide"/);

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
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(catalogSrc, sandbox);
  vm.runInContext(securitySrc, sandbox);

  const api = sandbox.window.ApuyaSecurity;
  assert.ok(api, "window.ApuyaSecurity should be exported");

  assert.equal(api.logCategory({ action: "Generated Items Sold Summary Report" }), "reports");
  assert.equal(api.logCategory({ action: "Signed in" }), "auth");

  const ref = new Date(2026, 11, 9, 14, 0, 0);
  const week = api.logDateBounds("week", null, ref);
  assert.equal(new Date(week.start).getDay(), 1);
  assert.equal(new Date(week.start).getDate(), 7);
  const month = api.logDateBounds("month", null, ref);
  assert.equal(new Date(month.start).getDate(), 1);
  assert.equal(api.logDateBounds("all", null, ref), null);

  const target = makeNode("SECTION");
  activeFallbackTarget = target;
  target.requestFullscreen = async () => { throw new Error("blocked"); };
  const btn = makeNode("BUTTON");
  btn.setAttribute("title", "legacy");

  const handle = api.bindSecurityFullscreenToggle({
    target,
    button: btn,
    openLabel: "Open activity log in full screen",
    exitLabel: "Exit activity log full screen",
  });
  assert.equal(btn.getAttribute("title"), null);
  assert.equal(btn.dataset.tooltip, "View full screen");

  await handle.handleClick();
  assert.equal(target.classList.contains("is-fullscreen"), true);
  assert.equal(body.classList.contains("sec-fullscreen-open"), true);
  assert.equal(btn.dataset.tooltip, "Exit full screen");

  (docListeners.get("keydown") || []).forEach((fn) => fn({ key: "Escape" }));
  assert.equal(target.classList.contains("is-fullscreen"), false);
  assert.equal(body.classList.contains("sec-fullscreen-open"), false);
  assert.equal(btn.dataset.tooltip, "View full screen");

  handle.destroy();
});
