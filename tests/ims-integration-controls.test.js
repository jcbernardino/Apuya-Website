const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const PUBLIC_JS = path.join(PUBLIC, "js");

function makeNode(tag) {
  const attrs = new Map();
  const listeners = new Map();
  const classSet = new Set();

  return {
    tagName: tag,
    textContent: "",
    innerHTML: "",
    hidden: false,
    value: "",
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
    dispatch(type, event) {
      (listeners.get(type) || []).forEach((fn) => fn(event || { type }));
    },
  };
}

test("ims-integration.html removes duplicate inline script, marks 3 managed tables, and adds 3 full-screen buttons without native title", () => {
  const html = fs.readFileSync(path.join(PUBLIC, "ims-integration.html"), "utf8");

  assert.doesNotMatch(html, /imsImportDssHelpBtn\?\.addEventListener/, "Duplicate inline script must be removed");
  assert.doesNotMatch(html, /id="imsBranchFilter"/, "Redundant page-native branch select must be removed in favor of unified #apuyaBranch");

  for (const managed of [
    'data-filter-managed="ims-sync"',
    'data-filter-managed="ims-live"',
    'data-filter-managed="ims-validation"',
  ]) {
    assert.ok(html.includes(managed), "Missing " + managed);
  }

  for (const noteId of ["imsNoSyncMatch", "imsNoLiveMatch", "imsNoValidation"]) {
    const tagMatch = html.match(new RegExp(`<p[^>]*id="${noteId}"[^>]*>`));
    assert.ok(tagMatch, "Missing empty note #" + noteId);
    assert.match(tagMatch[0], /data-search-empty/, "#" + noteId + " must declare data-search-empty");
  }

  for (const btnId of ["imsSyncFullscreenBtn", "imsLiveFullscreenBtn", "imsValidationFullscreenBtn"]) {
    const tagMatch = html.match(new RegExp(`<button[^>]*id="${btnId}"[^>]*>`));
    assert.ok(tagMatch, "Missing button #" + btnId);
    assert.match(tagMatch[0], /data-tooltip="View full screen"/, "#" + btnId + " must use data-tooltip");
    assert.doesNotMatch(tagMatch[0], /\btitle=/, "#" + btnId + " must not have native title");
  }
});

test("ims-integration.js fixes Discrepancies spelling, realtime lifecycle, and filter sync", () => {
  const src = fs.readFileSync(path.join(PUBLIC_JS, "ims-integration.js"), "utf8");
  assert.doesNotMatch(src, /Discrepancy\$\{/, "Must not produce 'Discrepancyies'");
  assert.match(src, /"Discrepancy"\s*:\s*"Discrepancies"/);
  assert.match(src, /table:\s*"ims_transaction_records"/);
  assert.match(src, /apuya:filters-applied/);
  assert.match(src, /state\.filterBranch/);
  assert.match(src, /\$\("apuyaBranch"\)\?\.value/);
  assert.match(src, /\$\("imsBranchFilter"\)\?\.addEventListener/);
  assert.match(src, /visibilitychange/);
  assert.match(src, /pagehide/);
});

test("ims-integration.js helpers handle localDateKey, parseFilterDate, week dateRangeBounds, and 3 full-screen toggles", async () => {
  const body = makeNode("body");
  const dateRangeEl = makeNode("select");
  const elements = {
    dateRange: dateRangeEl,
    imsSyncCard: makeNode("section"),
    imsSyncFullscreenBtn: makeNode("button"),
    imsLiveCard: makeNode("section"),
    imsLiveFullscreenBtn: makeNode("button"),
    imsValidationCard: makeNode("section"),
    imsValidationFullscreenBtn: makeNode("button"),
  };
  elements.imsSyncFullscreenBtn.setAttribute("title", "legacy");

  const docListeners = new Map();
  let fullscreenEl = null;

  const documentObj = {
    readyState: "loading",
    body,
    get fullscreenElement() { return fullscreenEl; },
    exitFullscreen: async () => {
      fullscreenEl = null;
      (docListeners.get("fullscreenchange") || []).forEach((fn) => fn());
    },
    getElementById: (id) => elements[id] || null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {},
    querySelectorAll: () => [],
    querySelector: () => null,
  };

  const windowObj = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };

  const context = vm.createContext({
    window: windowObj,
    document: documentObj,
    console, Date, Math, Map, Set, Number, String, Array, Object, RegExp, Error, Promise,
    localStorage: { getItem: () => null, setItem() {} },
  });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(PUBLIC_JS, "ims-integration.js"), "utf8"), context, { filename: "ims-integration.js" });

  const api = windowObj.ApuyaImsIntegration;
  assert.ok(api, "Expected window.ApuyaImsIntegration export");

  // Timezone-safe date helpers
  assert.equal(api.localDateKey("2026-12-07"), "2026-12-07");
  const parsed = api.parseFilterDate("2026-12-07");
  assert.ok(parsed instanceof Date);
  assert.equal(parsed.getFullYear(), 2026);
  assert.equal(parsed.getMonth(), 11);
  assert.equal(parsed.getDate(), 7);
  assert.equal(parsed.getHours(), 12);

  // Date range bounds including "week"
  dateRangeEl.value = "";
  api._setFilterDate("week");
  const weekBounds = api.dateRangeBounds();
  assert.ok(weekBounds && weekBounds.start <= weekBounds.end);
  assert.equal(weekBounds.start.getDay(), 1, "This Week must start on Monday");

  // Fullscreen toggles (native, silent-resolve fallback, reject fallback, Escape)
  const handles = api.initImsFullscreenToggles();
  assert.equal(handles.length, 3);
  assert.equal(elements.imsSyncFullscreenBtn.getAttribute("title"), null);
  assert.equal(elements.imsSyncFullscreenBtn.dataset.tooltip, "View full screen");

  // Native fullscreen enter & exit
  elements.imsSyncCard.requestFullscreen = async () => {
    fullscreenEl = elements.imsSyncCard;
    (docListeners.get("fullscreenchange") || []).forEach((fn) => fn());
  };
  await handles[0].handleClick();
  assert.equal(fullscreenEl, elements.imsSyncCard);
  assert.equal(elements.imsSyncFullscreenBtn.dataset.tooltip, "Exit full screen");
  assert.equal(elements.imsSyncFullscreenBtn.getAttribute("aria-pressed"), "true");

  await handles[0].handleClick();
  assert.equal(fullscreenEl, null);
  assert.equal(elements.imsSyncFullscreenBtn.dataset.tooltip, "View full screen");

  // Silent-resolve fallback + Escape on Live IMS card
  elements.imsLiveCard.requestFullscreen = async () => {};
  await handles[1].handleClick();
  assert.equal(elements.imsLiveCard.classList.contains("is-fullscreen"), true);
  assert.equal(body.classList.contains("ims-fullscreen-open"), true);
  assert.equal(elements.imsLiveFullscreenBtn.dataset.tooltip, "Exit full screen");

  (docListeners.get("keydown") || []).forEach((fn) => fn({ key: "Escape" }));
  assert.equal(elements.imsLiveCard.classList.contains("is-fullscreen"), false);
  assert.equal(body.classList.contains("ims-fullscreen-open"), false);
  assert.equal(elements.imsLiveFullscreenBtn.dataset.tooltip, "View full screen");

  // Reject fallback on Transaction Validation card
  elements.imsValidationCard.requestFullscreen = async () => { throw new Error("blocked"); };
  await handles[2].handleClick();
  assert.equal(elements.imsValidationCard.classList.contains("is-fullscreen"), true);
  assert.equal(elements.imsValidationFullscreenBtn.dataset.tooltip, "Exit full screen");
  await handles[2].handleClick();
  assert.equal(elements.imsValidationCard.classList.contains("is-fullscreen"), false);

  // Live IMS mirror validation records (matched, mismatched variance, pending zero stock, reviewed override)
  const liveValidated = api.buildLiveValidationRecords([
    {
      source_record_id: "abc111",
      source_table: "inventory_entries",
      branch: "DAET",
      source_event_at: "2026-12-08T09:00:00Z",
      record_data: { product: "T-GASUL", entry_date: "2026-12-08", beginning_stock: 123, added_stock: 0, refill_stock: 0, full_in: 0, full_out: 0, sold: 12, defective: 0, actual_count: 111 },
    },
    {
      source_record_id: "abc222",
      source_table: "inventory_entries",
      branch: "BASUD",
      source_event_at: "2026-12-08T09:05:00Z",
      record_data: { product: "11KG", entry_date: "2026-12-08", beginning_stock: 100, added_stock: 0, refill_stock: 0, full_in: 0, full_out: 0, sold: 10, defective: 0, actual_count: 85 },
    },
    {
      source_record_id: "abc333",
      source_table: "inventory_entries",
      branch: "SAN_FELIPE",
      source_event_at: "2026-12-08T09:10:00Z",
      record_data: { product: "TOWN GRIPO", entry_date: "2026-12-08", beginning_stock: 0, added_stock: 0, refill_stock: 0, full_in: 0, full_out: 0, sold: 0, defective: 0, actual_count: 0 },
    },
  ], {
    "live:abc222": { validated_by: "J.C. Bernardino", validated_at: "2026-12-08T09:20:00Z" },
  });
  assert.equal(liveValidated.length, 3);
  assert.equal(liveValidated[0].validation_status, "matched");
  assert.equal(liveValidated[0].quantity, 12);
  assert.equal(liveValidated[1].validation_status, "reviewed");
  assert.equal(liveValidated[1].validated_by, "J.C. Bernardino");
  assert.match(liveValidated[1].validation_note, /Quantity variance:.*-5/);
  assert.equal(liveValidated[2].validation_status, "pending");
});
