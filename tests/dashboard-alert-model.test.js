const test = require("node:test");
const assert = require("node:assert/strict");

global.window = {
  Data: { ims: { forecastDemand: () => ({ state: "insufficient" }) } },
};
const { derive } = require("../public/js/dashboard-alert-model.js");

const today = new Date(2026, 10, 26);

test("derives an out-of-stock alert only from an actual zero physical count", () => {
  const result = derive([{
    branch: "Daet",
    product: "11kg",
    entry_date: "2026-11-26",
    source_record_id: "test-row-1",
    source_event_at: "2026-11-26T10:00:00Z",
    actual_count: 0,
    safety_threshold: 10,
    beginning_stock: 10,
    added_stock: 0,
    refill_stock: 0,
    full_in: 0,
    full_out: 10,
    empties: 0,
    sold: 0,
    defective: 0,
  }], [], { today, todayKey: "2026-11-26" });

  assert.equal(result.alerts.length, 1);
  assert.equal(result.alerts[0].type, "Out of stock");
});

test("does not invent low-stock or variance alerts when required values are absent", () => {
  const result = derive([{
    branch: "Daet",
    product: "11kg",
    entry_date: "2026-11-26",
    source_record_id: "test-row-2",
    actual_count: 5,
  }], [], { today, todayKey: "2026-11-26" });

  assert.equal(result.alerts.length, 0);
  assert.ok(result.notices.some((notice) => notice.includes("required IMS count fields")));
});

test("calculates outstanding empties from real release and return quantities", () => {
  const result = derive([], [{
    branch: "Basud",
    entry_date: "2026-11-26",
    source_record_id: "test-tank-1",
    source_event_at: "2026-11-26T10:00:00Z",
    empties_released: 12,
    empties_returned: 4,
  }], { today, todayKey: "2026-11-26" });

  assert.equal(result.alerts.length, 1);
  assert.equal(result.alerts[0].type, "Outstanding empty tanks");
  assert.match(result.alerts[0].description, /8 remain outstanding/);
});
