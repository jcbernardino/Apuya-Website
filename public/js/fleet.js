// APUYA: DSS - shared fleet / trip helpers.
// Used by BOTH pages (labels, statuses, road routes). The trips themselves are stored
// through js/data.js (Supabase, or this browser in offline demo mode):
//   * Inventory & Tank Monitoring  -> Trip & Logistics Accountability table (approval)
//   * Strategic Analytics & DSS    -> Geospatial map (rider pointers, routes, empty-tank pickups)

window.Fleet = (function () {
  "use strict";

  // Camarines Norte towns and Apuya branches (approximate centers) used as From / To.
  const PLACES = {
    "Daet": [14.1122, 122.9553],
    "Magang": [14.1228, 122.9489],
    "Alawihao": [14.1014, 122.9317],
    "Basud": [14.0667, 122.9667],
    "Batobalani": [14.2367, 122.7433],
    "INC": [14.1180, 122.9502],
    "JPANG": [14.2917, 122.6975],
    "Labo": [14.1547, 122.8275],
    "Manguisoc": [14.0956, 123.0283],
    "Mercedes Centro": [14.1094, 123.0114],
    "Mercedes (Pambuhan)": [14.1094, 123.0114],
    "Pambuhan": [14.0842, 123.0358],
    "San Felipe": [14.0950, 122.9817],
    "San Lorenzo Ruiz": [14.0631, 122.9114],
    "San Roque": [14.1167, 123.0019],
    "Talisay": [14.1367, 122.9256],
    "Vinzons": [14.1719, 122.9067],
    "San Vicente": [14.0997, 122.9086],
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

  /* ---------------- routes ---------------- */
  function routeOf(t) {
    return t.route && t.route.length >= 2 ? t.route : [PLACES[t.from], PLACES[t.to]];
  }

  // Measure each leg so playback follows the road, including bends.
  function measureRoute(coords) {
    if (!Array.isArray(coords) || coords.length < 2 ||
        coords.some((p) => !Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;

    const radians = Math.PI / 180;
    const cumulative = [0];
    for (let i = 1; i < coords.length; i++) {
      const [lat1, lon1] = coords[i - 1];
      const [lat2, lon2] = coords[i];
      const a = Math.sin((lat2 - lat1) * radians / 2) ** 2 +
        Math.cos(lat1 * radians) * Math.cos(lat2 * radians) * Math.sin((lon2 - lon1) * radians / 2) ** 2;
      const segmentKm = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
      cumulative.push(cumulative[i - 1] + segmentKm);
    }
    const totalKm = cumulative[cumulative.length - 1];
    if (!(totalKm > 0)) return null;

    function pointAtKm(km) {
      if (km <= 0) return { pos: coords[0], index: 0 };
      if (km >= totalKm) return { pos: coords[coords.length - 1], index: coords.length - 2 };
      let left = 1;
      let right = cumulative.length - 1;
      while (left < right) {
        const middle = (left + right) >> 1;
        if (cumulative[middle] < km) left = middle + 1;
        else right = middle;
      }
      const index = left - 1;
      const fraction = (km - cumulative[index]) / (cumulative[left] - cumulative[index]);
      const [lat, lon] = coords[index];
      const [nextLat, nextLon] = coords[left];
      return { pos: [lat + (nextLat - lat) * fraction, lon + (nextLon - lon) * fraction], index };
    }

    return { coords, totalKm, pointAtKm };
  }

  function statusForProgress(p) {
    if (p <= 0) return "pending";
    if (p >= 100) return "closed";
    return "enroute";
  }

  function pointAt(route, pct) {
    const measured = measureRoute(route);
    if (!measured) return { pos: route[0], index: 0 };
    const ratio = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
    return measured.pointAtKm(measured.totalKm * ratio);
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
    routeOf: routeOf,
    measureRoute: measureRoute,
    pointAt: pointAt,
    statusForProgress: statusForProgress,
    ensureRoute: ensureRoute,
  };
})();
