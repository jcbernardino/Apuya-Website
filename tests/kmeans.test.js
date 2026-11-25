const test = require("node:test");
const assert = require("node:assert/strict");
const { cluster } = require("../public/js/kmeans.js");

test("groups spatially close verified points and separates distant groups", () => {
  const groups = cluster([
    { branch: "A", lat: 14.1, lng: 122.9 },
    { branch: "B", lat: 14.101, lng: 122.901 },
    { branch: "C", lat: 15.2, lng: 123.8 },
    { branch: "D", lat: 15.201, lng: 123.801 },
  ]);

  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((group) => group.branches).sort(), [2, 2]);
  assert.ok(groups.every((group) => group.avgDistanceKm > 0 && group.avgDistanceKm < 1));
  assert.ok(groups.every((group) => Number.isFinite(group.centroid.lat) && Number.isFinite(group.centroid.lng)));
});

test("filters invalid coordinate rows and returns empty when no usable points exist", () => {
  const groups = cluster([
    { branch: "Missing latitude", lng: 123 },
    { branch: "Out of range", lat: 14, lng: 240 },
    { branch: "", lat: 14, lng: 123 },
  ]);

  assert.deepEqual(groups, []);
});

test("same input yields deterministic membership and cluster IDs", () => {
  const points = [
    { branch: "East 1", lat: 14.1, lng: 123.1 },
    { branch: "East 2", lat: 14.11, lng: 123.11 },
    { branch: "West 1", lat: 14.9, lng: 122.4 },
    { branch: "West 2", lat: 14.91, lng: 122.41 },
  ];

  assert.deepEqual(cluster(points), cluster(points));
});
