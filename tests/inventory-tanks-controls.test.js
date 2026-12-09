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

test("inventory-tanks.html removes hardcoded confidence chips, adds favicon, managed filters, and fullscreen buttons without title", () => {
  const html = fs.readFileSync(path.join(PUBLIC, "inventory-tanks.html"), "utf8");

  assert.match(html, /<link rel="icon" href="assets\/images\/apuya-favicon\.png"/);
  assert.doesNotMatch(html, /Confidence:\s*Avg\s*87%/i);
  assert.ok(html.includes('id="invSummaryChip"'), "Missing #invSummaryChip");
  assert.ok(html.includes('id="tripSummaryChip"'), "Missing #tripSummaryChip");

  for (const asset of [
    "css/inventory.css?v=20261209-inv-fit-v1",
    "css/filters.css?v=20261208-inline-toolbar-v2",
    "js/data.js?v=20261208-polish-v1",
    "js/inventory.js?v=20261209-inv-fit-v1",
    "js/filters.js?v=20261208-inline-toolbar-v1",
  ]) {
    assert.ok(html.includes(asset), "Missing updated asset " + asset);
  }

  for (const managed of [
    'data-filter-managed="inventory-stock"',
    'data-filter-managed="inventory-bullets"',
    'data-filter-managed="inventory-tanks"',
    'data-filter-managed="inventory-trips"',
  ]) {
    assert.ok(html.includes(managed), "Missing " + managed);
  }

  for (const noteId of ["invEmpty", "bulletEmpty", "tankEmpty", "tripEmpty"]) {
    const match = html.match(new RegExp(`<p[^>]*id="${noteId}"[^>]*>`));
    assert.ok(match, "Missing empty note #" + noteId);
    assert.match(match[0], /data-search-empty/, "#" + noteId + " must have data-search-empty");
  }

  for (const btnId of ["invFullscreenBtn", "bulletFullscreenBtn", "tankTableViewBtn", "tripFullscreenBtn"]) {
    const match = html.match(new RegExp(`<button[^>]*id="${btnId}"[^>]*>`));
    assert.ok(match, "Missing fullscreen button #" + btnId);
    assert.match(match[0], /data-tooltip="View full screen"/, "#" + btnId + " must declare data-tooltip");
    assert.doesNotMatch(match[0], /\btitle=/, "#" + btnId + " must not declare native title");
  }
});

test("data.js maps tank_transactions product and inventory.css layers tooltips above sticky thead", () => {
  const dataSrc = fs.readFileSync(path.join(PUBLIC_JS, "data.js"), "utf8");
  const tankLoaderMatch = dataSrc.match(/async function loadLiveTankTransactions[\s\S]*?return records;/);
  assert.ok(tankLoaderMatch, "Missing loadLiveTankTransactions in data.js");
  assert.match(tankLoaderMatch[0], /product:\s*source\.product/);
  assert.match(dataSrc, /PROFILE_SUSPENDED_COLUMN_KEY/);
  assert.match(dataSrc, /markProfileSuspendedColumnMissing/);

  const css = fs.readFileSync(path.join(PUBLIC_CSS, "inventory.css"), "utf8");
  assert.match(css, /linear-gradient\(135deg,\s*var\(--teal-1\),\s*var\(--teal-2\)\)/);
  assert.match(css, /\.inv-scroll-wrap thead th,[\s\S]*?z-index:\s*2;/);
  assert.match(css, /\.inv-fullscreen-section \.section-head,[\s\S]*?z-index:\s*3;/);
  assert.match(css, /body\.inventory-fullscreen-open/);
});

test("inventory.js groups FIESTA/TOWNPO with tank_transactions, calculates empties, handles date bounds, and toggles fullscreen cleanly", async () => {
  const catalogSrc = fs.readFileSync(path.join(PUBLIC_JS, "ims-catalog.js"), "utf8");
  const inventorySrc = fs.readFileSync(path.join(PUBLIC_JS, "inventory.js"), "utf8");

  assert.match(inventorySrc, /data-filter-managed", "inventory-ims"/);
  assert.match(inventorySrc, /groupSyncedImsInventory\(imsInventoryEntries, imsTankTransactions\)/);
  assert.match(inventorySrc, /key:\s*"location",\s*label:\s*"Location",\s*type:\s*"select",\s*options:\s*STOCK_BRANCHES/);
  assert.match(inventorySrc, /Select a valid Apuya branch location\./);
  assert.match(inventorySrc, /apuya:ims-refresh/);
  assert.match(inventorySrc, /window\.addEventListener\("pagehide"/);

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
    Fleet: { PLACES: {}, TRIP_STATUS: {} },
    setTimeout,
    clearTimeout,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(catalogSrc, sandbox);
  vm.runInContext(inventorySrc, sandbox);

  const api = sandbox.window.ApuyaInventory;
  assert.ok(api, "window.ApuyaInventory should be exported");

  // 1. groupSyncedImsInventory + calculateImsEmpties
  const grouped = api.groupSyncedImsInventory(
    [
      {
        branch: "Daet",
        entry_date: "2026-12-07",
        product: "FIESTA",
        beginning_stock: 100,
        added_stock: 20,
        refill_stock: 5,
        full_in: 10,
        full_out: 4,
        empties: 15,
        sold: 18,
        defective: 1,
        actual_count: 112,
        source_event_at: "2026-12-07T08:00:00Z",
      },
      {
        branch: "Daet",
        entry_date: "2026-12-07",
        product: "TOWNPO",
        beginning_stock: 50,
        added_stock: 10,
        refill_stock: 0,
        full_in: 0,
        full_out: 2,
        empties: 6,
        sold: 7,
        defective: 0,
        actual_count: 51,
        source_event_at: "2026-12-07T09:00:00Z",
      },
    ],
    [
      {
        branch: "Daet",
        entry_date: "2026-12-07",
        product: "FIESTA",
        empties_released: 6,
        empties_returned: 4,
        source_event_at: "2026-12-07T10:00:00Z",
      },
    ]
  );

  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].productKey, "FIESTA/TOWNPO");
  assert.equal(grouped[0].sold, 25);
  assert.equal(grouped[0].borrowed, 6);
  assert.equal(grouped[0].returned, 4);
  assert.equal(grouped[0].defective, 1);
  assert.equal(grouped[0].actual_count, 163);
  assert.equal(api.calculateImsEmpties(grouped[0]), 23); // 25 - 6 + 4

  // 1b. buildBulletGroups prefers manual records and falls back to latest live IMS snapshot when empty
  const imsBulletGroups = api.buildBulletGroups([], [
    { branch: "Daet", product: "T-GASUL", entry_date: "2026-12-06", actual_count: 100, safety_threshold: 40, source_event_at: "2026-12-06T10:00:00Z" },
    { branch: "Daet", product: "T-GASUL", entry_date: "2026-12-07", actual_count: 142, safety_threshold: null, source_event_at: "2026-12-07T18:00:00Z" },
  ]);
  assert.equal(imsBulletGroups.length, 1);
  assert.equal(imsBulletGroups[0].source, "ims");
  assert.equal(imsBulletGroups[0].remaining, 142);
  assert.equal(imsBulletGroups[0].safety, 50);
  assert.equal(imsBulletGroups[0].isDefaultSafety, true);

  const manualBulletGroups = api.buildBulletGroups(
    [{ branch: "Basud", product: "11kg", remaining: 30, safety: 60 }],
    [{ branch: "Daet", product: "T-GASUL", entry_date: "2026-12-07", actual_count: 142 }]
  );
  assert.equal(manualBulletGroups.length, 1);

  // 1c. buildInventoryDisplayRows falls back to latest live IMS snapshot when manual inventory is empty
  const imsDisplay = api.buildInventoryDisplayRows([], [
    { branch: "Daet", product: "T-GASUL", entry_date: "2026-12-07", beginning_stock: 142, added_stock: 10, refill_stock: 5, actual_count: 123, safety_threshold: 20, source_event_at: "2026-12-07T09:00:00Z" },
    { branch: "Daet", product: "T-GASUL", entry_date: "2026-12-08", beginning_stock: 123, added_stock: 4, refill_stock: 2, actual_count: 111, safety_threshold: 20, source_event_at: "2026-12-08T09:00:00Z" },
    { branch: "San Felipe", product: "TOWN GRIPO", entry_date: "2026-12-07", beginning_stock: 0, added_stock: 0, refill_stock: 0, actual_count: 0, safety_threshold: 20, source_event_at: "2026-12-07T09:00:00Z" },
  ]);
  assert.equal(imsDisplay.source, "ims");
  assert.equal(imsDisplay.rows.length, 2);
  const daetDisplay = imsDisplay.rows.find((r) => r.branch === "Daet");
  assert.equal(daetDisplay.beginning, 123);
  assert.equal(daetDisplay.additional, 6);
  assert.equal(daetDisplay.remaining, 111);
  assert.equal(daetDisplay.physicalCount, 111);
  assert.equal(daetDisplay.batchNumber, "IMS-20261208");
  assert.equal(daetDisplay.safety, 20);
  assert.equal(daetDisplay.source, "ims");

  const manualDisplay = api.buildInventoryDisplayRows([{ id: "m1", branch: "Basud", product: "11kg", remaining: 30, safety: 20 }], [
    { branch: "Daet", product: "T-GASUL", entry_date: "2026-12-08", actual_count: 111 },
  ]);
  assert.equal(manualDisplay.source, "manual");
  assert.equal(manualDisplay.rows.length, 1);
  assert.equal(manualBulletGroups[0].source, "manual");
  assert.equal(manualBulletGroups[0].branch, "Basud");

  // 2. Local date parsing & week range bounds
  const parsed = api.parseFilterDate("2026-12-07");
  assert.equal(parsed.getFullYear(), 2026);
  assert.equal(parsed.getMonth(), 11);
  assert.equal(parsed.getDate(), 7);

  const wed = new Date(2026, 11, 9, 14, 0, 0);
  const weekBounds = api.dateRangeBounds("week", null, wed);
  assert.equal(weekBounds.start.getDay(), 1); // Monday
  assert.equal(weekBounds.start.getDate(), 7);

  // 3. Fullscreen fallback + Escape + single data-tooltip
  const target = makeNode("SECTION");
  activeFallbackTarget = target;
  target.requestFullscreen = async () => { throw new Error("blocked"); };
  const btn = makeNode("BUTTON");
  btn.setAttribute("title", "legacy");

  const handle = api.bindInventoryFullscreenToggle({
    target,
    button: btn,
    openLabel: "Open IMS inventory entries in full screen",
    exitLabel: "Exit IMS inventory entries full screen",
  });
  assert.equal(btn.getAttribute("title"), null);
  assert.equal(btn.dataset.tooltip, "View full screen");

  await handle.handleClick();
  assert.equal(target.classList.contains("is-fullscreen"), true);
  assert.equal(body.classList.contains("inventory-fullscreen-open"), true);
  assert.equal(btn.dataset.tooltip, "Exit full screen");

  (docListeners.get("keydown") || []).forEach((fn) => fn({ key: "Escape" }));
  assert.equal(target.classList.contains("is-fullscreen"), false);
  assert.equal(body.classList.contains("inventory-fullscreen-open"), false);
  assert.equal(btn.dataset.tooltip, "View full screen");

  handle.destroy();
});

test("inventory.css and inventory.js provide spacious 8-column compact view and 16-column expanded sticky toggle", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "public", "css", "inventory.css"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "js", "inventory.js"), "utf8");
  assert.match(css, /\.ims-inventory-table-wrap\s*\{[^}]*scrollbar-gutter:\s*stable/s);
  assert.match(css, /\.ims-inventory-table-wrap:not\(\.is-expanded-cols\)\s*\{[^}]*overflow-x:\s*hidden/s);
  assert.match(css, /\.ims-inventory-table-wrap\.is-expanded-cols\s+\.data-table\s*\{[^}]*min-width:\s*1560px/s);
  assert.match(css, /\.ims-inventory-table-wrap\.is-expanded-cols\s+tbody\s+td:not\(\[colspan\]\):nth-child\(1\)[\s\S]*position:\s*sticky;[\s\S]*left:\s*0;/);
  assert.match(css, /\.ims-inventory-table-wrap\.is-expanded-cols\s+tbody\s+td:not\(\[colspan\]\):nth-child\(2\)[\s\S]*position:\s*sticky;[\s\S]*left:\s*136px;/);
  assert.match(js, /id\s*=\s*"imsInventoryColsBtn"/);
  assert.match(js, /is-expanded-cols/);
  assert.match(css, /@media\s*\(max-width:\s*640px\)[\s\S]*\.head-actions\s+\.chip[\s\S]*white-space:\s*normal/);
});
