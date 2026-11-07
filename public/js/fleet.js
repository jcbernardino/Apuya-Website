// APUYA: DSS - shared fleet / trip helpers.
// Used by BOTH pages (labels, statuses, road routes). The trips themselves are stored
// through js/data.js (Supabase, or this browser in offline demo mode):
//   * Inventory & Tank Monitoring  -> Trip & Logistics Accountability table (approval)
//   * Strategic Analytics & DSS    -> Geospatial map (rider pointers, routes, empty-tank pickups)

window.Fleet = (function () {
  "use strict";

  // Camarines Norte towns (approximate centers) used as From / To.
  const PLACES = {
    "Daet": [14.1122, 122.9553],
    "Basud": [14.0667, 122.9667],
    "Mercedes (Pambuhan)": [14.1094, 123.0114],
    "Vinzons": [14.1719, 122.9067],
    "Talisay": [14.1367, 122.9256],
    "San Vicente": [14.0997, 122.9086],
    "Labo": [14.1547, 122.8275],
    "Paracale": [14.2833, 122.7833],
    "Jose Panganiban": [14.2917, 122.6975],
    "Capalonga": [14.3383, 122.4958],
  };

  const VEHICLE_TYPES = ["Truck", "Hauler", "L300"];

  // Trip status (stored) -> how it reads on the map.
  const MAP_STATUS = {
    pending: { label: "Loading", badge: "badge-orange", pin: "is-loading" },
    enroute: { label: "On the way", badge: "badge-green", pin: "" },
    closed: { label: "Delivered", badge: "badge-gray", pin: "is-done" },
  };

  // Trip status as it reads in the Trip & Logistics table.
  const TRIP_STATUS = {
    closed: { label: "Closed", badge: "badge-green" },
    enroute: { label: "On-Route", badge: "badge-teal" },
    pending: { label: "Pending", badge: "badge-orange" },
  };

  function vehicleLabel(t) {
    return t.type + (t.make ? " (" + t.make + ")" : "");
  }

  function progressForStatus(status, current) {
    if (status === "pending") return 0;
    if (status === "closed") return 100;
    return current > 0 && current < 100 ? current : 50;
  }

  function statusForProgress(p) {
    if (p <= 0) return "pending";
    if (p >= 100) return "closed";
    return "enroute";
  }

  /* ---------------- routes ---------------- */
  function routeOf(t) {
    return t.route && t.route.length >= 2 ? t.route : [PLACES[t.from], PLACES[t.to]];
  }

  function dist(a, b) {
    const k = Math.cos(((a[0] + b[0]) / 2) * (Math.PI / 180));
    const dx = (b[1] - a[1]) * k;
    const dy = b[0] - a[0];
    return Math.sqrt(dx * dx + dy * dy);
  }

  // Point pct% along a polyline, plus how many vertices were passed.
  function pointAt(route, pct) {
    if (route.length < 2) return { pos: route[0], index: 0 };
    const seg = [];
    let total = 0;
    for (let i = 1; i < route.length; i++) {
      const d = dist(route[i - 1], route[i]);
      seg.push(d);
      total += d;
    }
    let target = (total * Math.max(0, Math.min(100, pct))) / 100;
    for (let i = 0; i < seg.length; i++) {
      if (target <= seg[i] || i === seg.length - 1) {
        const t = seg[i] === 0 ? 0 : Math.min(1, target / seg[i]);
        return {
          pos: [route[i][0] + (route[i + 1][0] - route[i][0]) * t, route[i][1] + (route[i + 1][1] - route[i][1]) * t],
          index: i,
        };
      }
      target -= seg[i];
    }
    return { pos: route[route.length - 1], index: route.length - 2 };
  }

  // Road route from the free OSRM demo server; falls back to a straight line.
  async function fetchRoute(from, to) {
    const straight = { coords: [from, to], road: false };
    if (!window.fetch) return straight;
    const ctrl = window.AbortController ? new AbortController() : null;
    const timer = window.setTimeout(() => ctrl && ctrl.abort(), 7000);
    try {
      const url =
        "https://router.project-osrm.org/route/v1/driving/" +
        from[1] + "," + from[0] + ";" + to[1] + "," + to[0] +
        "?overview=full&geometries=geojson";
      const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!res.ok) return straight;
      const data = await res.json();
      const line = data && data.routes && data.routes[0] && data.routes[0].geometry.coordinates;
      if (!line || line.length < 2) return straight;
      return { coords: line.map((c) => [c[1], c[0]]), road: true };
    } catch (err) {
      return straight;
    } finally {
      window.clearTimeout(timer);
    }
  }

  async function ensureRoute(t) {
    if (t.route && t.route.length >= 2) return t;
    const r = await fetchRoute(PLACES[t.from], PLACES[t.to]);
    t.route = r.coords;
    t.road = r.road;
    return t;
  }

  return {
    PLACES: PLACES,
    VEHICLE_TYPES: VEHICLE_TYPES,
    MAP_STATUS: MAP_STATUS,
    TRIP_STATUS: TRIP_STATUS,
    vehicleLabel: vehicleLabel,
    progressForStatus: progressForStatus,
    statusForProgress: statusForProgress,
    routeOf: routeOf,
    pointAt: pointAt,
    ensureRoute: ensureRoute,
  };
})();
