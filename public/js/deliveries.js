// APUYA: DSS - Delivery rider tracking on the map.
// Every trip in the shared fleet list (js/fleet.js) is drawn here: a rider pointer with
// the vehicle, plus its route. Once the owner APPROVES a trip (Inventory & Tank Monitoring
// page) its empty-tank pickup also appears on the map.

(function () {
  "use strict";

  const ICONS = {
    Truck:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6h11v10H2z"/><path d="M13 9h4.5l3.5 3.5V16h-8z"/><circle cx="7" cy="17.5" r="1.8" fill="currentColor"/><circle cx="17" cy="17.5" r="1.8" fill="currentColor"/></svg>',
    Hauler:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 7h13v9h-13z"/><path d="M14.5 10h3l3 3v3h-6z"/><path d="M5 7v9M9 7v9"/><circle cx="5" cy="17.5" r="1.6" fill="currentColor"/><circle cx="10" cy="17.5" r="1.6" fill="currentColor"/><circle cx="18" cy="17.5" r="1.6" fill="currentColor"/></svg>',
    L300:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 16V9l3-4h9l5 5 3 2v4z"/><path d="M5 5v5h14"/><circle cx="7" cy="17.5" r="1.8" fill="currentColor"/><circle cx="17" cy="17.5" r="1.8" fill="currentColor"/></svg>',
    Tank:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6M10 3v2.2M14 3v2.2"/><path d="M8 21h8a2 2 0 0 0 2-2v-7a5 5 0 0 0-3-4.6V5.2H9v2.2A5 5 0 0 0 6 12v7a2 2 0 0 0 2 2z"/><line x1="6.5" y1="14" x2="17.5" y2="14"/></svg>',
  };

  const MAP_STATUS = Fleet.MAP_STATUS;
  const DEMO_KM_PER_SECOND = 1;

  function kilometersLeft(value) {
    if (value === 0) return "0 km remaining";
    if (value < 0.05) return "<0.1 km remaining";
    return value.toFixed(1) + " km remaining";
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function nowHM() {
    const d = new Date();
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  document.addEventListener("DOMContentLoaded", async () => {
    const form = document.getElementById("deliveryForm");
    if (!form) return;

    const list = document.getElementById("deliveryList");
    const empty = document.getElementById("deliveryEmpty");
    const countChip = document.getElementById("deliveryCount");
    const sidebar = document.getElementById("sidebar");
    const topbar = document.querySelector(".topbar");
    const routePreviews = el("div");
    document.body.appendChild(routePreviews);
    let activePreview = null;
    let tripsLoadState = "loading";
    let tripsLoading = false;
    let tripsRefreshQueued = false;
    let tripsRealtimeStatus = "CONNECTING";
    let tripsPollTimer = null;
    let stopTripUpdates = () => {};
    const errBox = document.getElementById("dlError");
    const fRider = document.getElementById("dlRider");
    const fType = document.getElementById("dlType");
    const fMake = document.getElementById("dlMake");
    const fPlate = document.getElementById("dlPlate");
    const fFull = document.getElementById("dlFull");
    const fFrom = document.getElementById("dlFrom");
    const fTo = document.getElementById("dlTo");
    const map = window.apuyaMap || null;
    const host = document.getElementById("clusterMap");
    const controlsHost = document.getElementById("clusterMapControls");
    const legendHost = document.getElementById("deliveryMapLegend");
    const getShowVehiclesButton = () => document.querySelector('#clusterMapControls .map-actions [data-act="vehicles"]');
    const branchKeyOf = (value) => (window.ApuyaImsCatalog && typeof window.ApuyaImsCatalog.branchKey === "function"
      ? window.ApuyaImsCatalog.branchKey(value)
      : String(value || "").trim().toLowerCase());

    Object.keys(Fleet.PLACES).forEach((name) => {
      fFrom.appendChild(new Option(name, name));
      fTo.appendChild(new Option(name, name));
    });
    fFrom.value = "Daet";
    fTo.value = "Jose Panganiban";

    let trips = [];
    const layers = {}; // trip id -> layerGroup + marker
    const miniMaps = {}; // trip id -> compact live route preview
    const saveTimers = {};
    const routePlans = new WeakMap();
    const demos = new Map();
    const tripControls = new Map();
    let demoFrame = 0;
    let lastDemoPaint = 0;
    let vehicleCount = null;

    function fail(err, what) {
      console.error("[APUYA] " + what + ":", err);
      Portal.toast("Couldn't " + what + ": " + (err && err.message ? err.message : "please try again"), 5200);
    }

    // Only explicit trip status changes are saved.
    function scheduleSave(t) {
      window.clearTimeout(saveTimers[t.id]);
      saveTimers[t.id] = window.setTimeout(() => {
        Data.trips.save(t).catch((err) => fail(err, "save the trip"));
      }, 500);
    }

    function showError(msg) {
      errBox.textContent = msg;
      errBox.hidden = !msg;
    }

    function startTripsFallbackPolling() {
      if (tripsPollTimer) return;
      tripsPollTimer = window.setInterval(() => {
        if (!document.hidden) void loadDeliveryTrips();
      }, 30000);
    }

    function stopTripsFallbackPolling() {
      window.clearInterval(tripsPollTimer);
      tripsPollTimer = null;
    }

    function routePlan(t) {
      const cached = routePlans.get(t);
      if (cached && cached.source === t.route) return cached.plan;
      const plan = Fleet.measureRoute(Fleet.routeOf(t));
      routePlans.set(t, { source: t.route, plan });
      return plan;
    }

    function routeView(t, now = performance.now()) {
      const demo = demos.get(t.id);
      const plan = demo?.plan || routePlan(t);
      if (!plan) return null;
      const savedRatio = Math.max(0, Math.min(100, Number(t.progress) || 0)) / 100;
      const distance = demo
        ? Math.min(plan.totalKm, Math.max(0, now - demo.startedAt) / 1000 * DEMO_KM_PER_SECOND)
        : plan.totalKm * savedRatio;
      const remaining = Math.max(0, plan.totalKm - distance);
      const point = plan.pointAtKm(distance);
      return {
        plan,
        point,
        percent: distance / plan.totalKm * 100,
        remaining,
        demo,
        running: Boolean(demo && remaining > 0),
      };
    }

    function demoLabel(view) {
      return view?.demo ? (view.running ? "Demo moving" : "Demo arrived") : "";
    }

    function distanceLabel(view) {
      const estimate = view.plan.coords.length === 2 && view.remaining > 0 ? "≈ " : "";
      return estimate + kilometersLeft(view.remaining);
    }

    function updateTripControls(t, view) {
      const controls = tripControls.get(t.id);
      if (!controls) return;
      controls.meter.value = view?.percent ?? 0;
      controls.distance.textContent = view ? distanceLabel(view) : "Route distance unavailable";
      const label = view?.running ? "Demo moving · 1 km/s" : demoLabel(view);
      if (controls.demoStatus.textContent !== label) controls.demoStatus.textContent = label;
      controls.demoButton.disabled = !view;
      const action = view?.running ? "Stop demo" : view?.demo ? "Replay demo" : "Start demo";
      if (controls.demoButton.textContent !== action) controls.demoButton.textContent = action;
    }

    function paintTrip(t, view) {
      const layer = layers[t.id];
      if (layer && layer.plan !== view?.plan) {
        drawTrip(t, view);
        return;
      }
      updateTripControls(t, view);
      updateMiniMap(t, view);
      if (!layer || !view) return;
      const { plan, point } = view;
      layer.traveled.setLatLngs(plan.coords.slice(0, point.index + 1).concat([point.pos]));
      layer.marker.setLatLng(point.pos);
      layer.distance.textContent = (view.demo ? demoLabel(view) + " · " : "") + distanceLabel(view);
    }

    function animateDemos(now) {
      demoFrame = 0;
      if (now - lastDemoPaint >= 70) {
        lastDemoPaint = now;
        for (const t of trips) {
          const demo = demos.get(t.id);
          if (!demo?.playing) continue;
          const view = routeView(t, now);
          demo.playing = view.running;
          paintTrip(t, view);
        }
      }
      if ([...demos.values()].some((demo) => demo.playing)) demoFrame = requestAnimationFrame(animateDemos);
    }

    function startDemo(t) {
      const plan = routePlan(t);
      if (!plan) return;
      const startedAt = performance.now();
      demos.set(t.id, { plan, startedAt, playing: true, from: t.from, to: t.to });
      paintTrip(t, routeView(t, startedAt));
      if (!demoFrame) demoFrame = requestAnimationFrame(animateDemos);
    }

    /* ---------------- map legend ---------------- */
    if (map && legendHost && !legendHost.querySelector(".map-legend")) {
      const legend = el("div", "map-legend");
      legend.innerHTML =
        '<strong class="map-legend-title">Delivery map key</strong>' +
        '<span class="lg rider-key"><i class="lg-rider-pin">' + ICONS.Truck + '</i>Vehicle marker</span>' +
        '<span class="map-legend-hint">Pin color shows delivery status</span>' +
        '<span class="lg"><i class="lg-dot" style="background:#00857e"></i>Rider on the way</span>' +
        '<span class="lg"><i class="lg-dot" style="background:#e28003"></i>Loading</span>' +
        '<span class="lg"><i class="lg-dot" style="background:#6b7f7d"></i>Delivered</span>' +
        '<span class="lg"><i class="lg-dot lg-tank"></i>Empty tanks picked up (approved)</span>';
      vehicleCount = el("span", "map-vehicle-count");
      vehicleCount.setAttribute("aria-live", "polite");
      legend.appendChild(vehicleCount);
      legendHost.appendChild(legend);
    }

    function showAllVehicles() {
      if (!map || !window.L || !trips.length) return false;
      const routePoints = trips.reduce((all, trip) => all.concat(Fleet.routeOf(trip)), []);
      const bounds = L.latLngBounds(routePoints);
      if (!bounds.isValid()) return false;
      map.flyToBounds(bounds, { padding: [56, 56], maxZoom: 13, duration: 0.65 });
      return true;
    }

    if (controlsHost) {
      controlsHost.addEventListener("click", (event) => {
        const btn = event.target.closest('[data-act="vehicles"]');
        if (!btn) return;
        if (!showAllVehicles()) Portal.toast("No delivery vehicles are saved on the map yet.");
      });
    }
    document.addEventListener("apuya:cluster-map-controls-ready", () => updateCount());

    function updateMiniMap(t, view) {
      const preview = miniMaps[t.id];
      if (!preview || !view) return;
      const { plan, point } = view;
      const route = plan.coords;
      if (preview.plan !== plan) {
        preview.route.setLatLngs(route);
        preview.start.setLatLng(route[0]);
        preview.end.setLatLng(route[route.length - 1]);
        preview.map.fitBounds(L.latLngBounds(route), { padding: [12, 12], maxZoom: 11, animate: false });
        preview.plan = plan;
      }
      preview.traveled.setLatLngs(route.slice(0, point.index + 1).concat([point.pos]));
      preview.vehicle.setLatLng(point.pos);
      if (preview.pinStatus !== t.status) {
        preview.vehicle.setIcon(L.divIcon({
          className: "dl-mini-vehicle-wrap",
          html: '<span class="dl-mini-vehicle ' + MAP_STATUS[t.status].pin + '">' + (ICONS[t.type] || ICONS.Truck) + "</span>",
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        }));
        preview.pinStatus = t.status;
      }
      preview.progress.textContent = (demoLabel(view) || MAP_STATUS[t.status].label) + " · " + distanceLabel(view);
      preview.progress.className = "dl-map-progress " + MAP_STATUS[t.status].badge;
    }

    function initMiniMap(t, container, progressLabel) {
      if (!window.L || !container) return;
      const view = routeView(t);
      if (!view) return;
      const route = view.plan.coords;

      const mini = L.map(container, {
        zoomControl: false,
        attributionControl: false,
        dragging: false,
        touchZoom: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
        boxZoom: false,
        keyboard: false,
        tap: false,
        zoomSnap: 0.25,
      });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        referrerPolicy: "strict-origin-when-cross-origin",
      }).addTo(mini);

      const routeLine = L.polyline(route, { color: "#4b9d98", weight: 4, opacity: 0.55, dashArray: "5 6", lineCap: "round" }).addTo(mini);
      const traveledLine = L.polyline([], { color: "#00857e", weight: 4, opacity: 0.95, lineCap: "round" }).addTo(mini);
      const endpointOptions = { radius: 4, color: "#0a6b65", weight: 1.5, fillColor: "#fff", fillOpacity: 1 };
      const start = L.circleMarker(route[0], endpointOptions).bindTooltip("From: " + t.from, { direction: "top" }).addTo(mini);
      const end = L.circleMarker(route[route.length - 1], endpointOptions).bindTooltip("To: " + t.to, { direction: "top" }).addTo(mini);
      const vehicle = L.marker(view.point.pos, { keyboard: false }).addTo(mini);
      const bounds = L.latLngBounds(route);
      mini.fitBounds(bounds, { padding: [12, 12], maxZoom: 11 });

      miniMaps[t.id] = { map: mini, route: routeLine, traveled: traveledLine, start: start, end: end, vehicle: vehicle, progress: progressLabel, plan: view.plan, pinStatus: null };
      updateMiniMap(t, view);
      window.setTimeout(() => mini.invalidateSize({ pan: false }), 80);
    }

    function hideRoutePreview() {
      if (!activePreview) return;
      activePreview.panel.classList.remove("is-visible");
      activePreview.panel.setAttribute("aria-hidden", "true");
      activePreview = null;
    }

    function showRoutePreview(anchor, panel, mini) {
      if (!mini || sidebar?.classList.contains("is-open")) return;
      const gap = 8;
      const viewport = document.documentElement;
      const leftEdge = Math.max(0, sidebar?.getBoundingClientRect().right ?? 0) + gap;
      const rightEdge = viewport.clientWidth - gap;
      const topEdge = Math.max(0, topbar?.getBoundingClientRect().bottom ?? 0) + gap;
      const bottomEdge = viewport.clientHeight - gap;
      const rect = anchor.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      const contentRect = anchor.closest(".dl-item-content").getBoundingClientRect();
      const visibleTop = Math.max(topEdge, listRect.top, contentRect.top);
      const visibleBottom = Math.min(bottomEdge, listRect.bottom, contentRect.bottom);
      if (rect.bottom <= visibleTop || rect.top >= visibleBottom || bottomEdge - topEdge < 100) {
        if (activePreview?.panel === panel) hideRoutePreview();
        return;
      }

      const opening = activePreview?.panel !== panel;
      const previousWidth = panel.offsetWidth;
      const previousHeight = panel.offsetHeight;
      if (opening) hideRoutePreview();
      const width = Math.min(300, rightEdge - leftEdge);
      panel.style.width = width + "px";
      panel.style.maxHeight = bottomEdge - topEdge + "px";
      const fullHeight = panel.offsetHeight;
      const above = rect.top - topEdge - gap;
      const below = bottomEdge - rect.bottom - gap;
      const openAbove = above >= fullHeight || (below < fullHeight && above >= below);
      const available = openAbove ? above : below;
      if (available >= 120 && available < fullHeight) panel.style.maxHeight = available + "px";

      const height = panel.offsetHeight;
      const left = Math.min(rightEdge - width, Math.max(leftEdge, rect.left + (rect.width - width) / 2));
      const top = openAbove ? rect.top - gap - height : rect.bottom + gap;
      panel.style.left = left + "px";
      panel.style.top = Math.min(bottomEdge - height, Math.max(topEdge, top)) + "px";
      panel.classList.add("is-visible");
      panel.setAttribute("aria-hidden", "false");
      activePreview = { anchor, panel, mini };
      if (opening || width !== previousWidth || height !== previousHeight) {
        window.requestAnimationFrame(() => {
          if (activePreview?.panel !== panel) return;
          mini.map.invalidateSize({ pan: false });
          mini.map.fitBounds(L.latLngBounds(mini.plan.coords), { padding: [12, 12], maxZoom: 11, animate: false });
        });
      }
    }

    window.addEventListener("scroll", () => {
      if (!activePreview) return;
      const { anchor, panel, mini } = activePreview;
      if (document.activeElement === anchor) showRoutePreview(anchor, panel, mini);
      else hideRoutePreview();
    }, { capture: true, passive: true });
    window.addEventListener("resize", hideRoutePreview, { passive: true });
    document.addEventListener("pointerdown", (event) => {
      if (activePreview && !activePreview.anchor.contains(event.target)) hideRoutePreview();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") hideRoutePreview();
    });

    function clearMiniMaps() {
      hideRoutePreview();
      Object.keys(miniMaps).forEach((id) => {
        miniMaps[id].map.remove();
        delete miniMaps[id];
      });
      routePreviews.replaceChildren();
    }

    /* ---------------- map drawing ---------------- */
    function popupContent(t) {
      const box = el("div", "rider-popup");
      const row = (label, value) => {
        const p = el("div");
        p.appendChild(el("strong", null, label + ": "));
        p.appendChild(document.createTextNode(value));
        box.appendChild(p);
      };
      row("Trip", t.id);
      row("Rider", t.driver);
      row("Vehicle use", Fleet.vehicleLabel(t));
      row("Plate number", t.plate);
      row("Route", t.from + " \u2192 " + t.to);
      row("Status", MAP_STATUS[t.status].label);
      const distance = el("div", "rider-popup-distance");
      box.appendChild(distance);
      row("Full goods", String(t.full));
      if (t.approved && t.empties > 0) row("Empty tanks", t.empties + " picked up (approved)");
      else row("Empty tanks", t.empties == null ? "not recorded yet" : t.empties + " recorded, waiting for approval");
      return { box, distance };
    }

    function pickupPopup(t) {
      const box = el("div", "rider-popup");
      const row = (label, value) => {
        const p = el("div");
        p.appendChild(el("strong", null, label + ": "));
        p.appendChild(document.createTextNode(value));
        box.appendChild(p);
      };
      row("Empty tank pickup", t.empties + " empties");
      row("Picked up at", t.to);
      row("Returning to", t.from);
      row("Vehicle", Fleet.vehicleLabel(t) + " \u00B7 " + t.plate);
      row("Trip", t.id + " (approved)");
      if (t.empties < t.full) row("Not yet returned", String(t.full - t.empties));
      return box;
    }

    function removeLayers(id) {
      if (layers[id] && map) map.removeLayer(layers[id].group);
      delete layers[id];
    }

    function drawTrip(t, view = routeView(t)) {
      updateTripControls(t, view);
      updateMiniMap(t, view);
      if (!map || !window.L) return;
      removeLayers(t.id);
      if (!view) return;

      const route = view.plan.coords;
      const group = L.layerGroup().addTo(map);
      const st = MAP_STATUS[t.status];

      L.polyline(route, { color: "#0a6b65", weight: 4, opacity: 0.35, dashArray: "8 8" }).addTo(group);

      const { point } = view;
      const done = route.slice(0, point.index + 1).concat([point.pos]);
      const traveled = L.polyline(done, { color: "#00857e", weight: 5, opacity: 0.95 }).addTo(group);

      [[route[0], "From: " + t.from], [route[route.length - 1], "To: " + t.to]].forEach((pt) => {
        L.circleMarker(pt[0], { radius: 6, color: "#0a6b65", weight: 2, fillColor: "#fff", fillOpacity: 1 })
          .bindTooltip(pt[1], { direction: "top" })
          .addTo(group);
      });

      // Empty-tank pickup: only after the owner approved the trip.
      if (t.approved && t.empties > 0) {
        L.polyline(route.slice().reverse(), { color: "#e28003", weight: 4, opacity: 0.85, dashArray: "2 9", lineCap: "round" }).addTo(group);
        const pickIcon = L.divIcon({
          className: "",
          html: '<div class="pickup-pin">' + ICONS.Tank + "</div>",
          iconSize: [36, 46],
          iconAnchor: [-24, 46],
          popupAnchor: [-6, -42],
        });
        L.marker(route[route.length - 1], { icon: pickIcon, title: t.empties + " empty tanks picked up", zIndexOffset: 900 })
          .bindPopup(pickupPopup(t))
          .bindTooltip(t.empties + " empties", { permanent: true, direction: "right", offset: [44, -22], className: "rider-tip pickup-tip" })
          .addTo(group);
      }

      const icon = L.divIcon({
        className: "",
        html: '<div class="rider-pin ' + st.pin + '">' + (ICONS[t.type] || ICONS.Truck) + "</div>",
        iconSize: [40, 50],
        iconAnchor: [20, 50],
        popupAnchor: [0, -46],
      });
      const { box, distance } = popupContent(t);
      distance.textContent = (view.demo ? demoLabel(view) + " · " : "") + distanceLabel(view);
      const marker = L.marker(point.pos, { icon: icon, title: Fleet.vehicleLabel(t) + " - " + t.plate, zIndexOffset: 1000 })
        .bindPopup(box)
        .bindTooltip(t.plate, { permanent: true, direction: "right", offset: [16, -22], className: "rider-tip" })
        .addTo(group);

      layers[t.id] = { group, marker, traveled, distance, plan: view.plan };
    }

    function redrawAll() {
      Object.keys(layers).forEach(removeLayers);
      trips.forEach((trip) => drawTrip(trip));
    }

    function locate(t) {
      if (!map || !layers[t.id]) return;
      if (host) host.scrollIntoView({ behavior: "smooth", block: "center" });
      map.flyToBounds(L.latLngBounds(layers[t.id].plan.coords), { padding: [50, 50], maxZoom: 12 });
      window.setTimeout(() => layers[t.id] && layers[t.id].marker.openPopup(), 900);
    }

    // Fill in road routes for trips that only have a straight line so far.
    function loadRoutes() {
      return Promise.all(
        trips
          .filter((t) => !(t.route && t.route.length >= 2))
          .map((t) =>
            Fleet.ensureRoute(t).then(() => {
              drawTrip(t);
              return Data.trips.save(t).catch((err) => fail(err, "save the route"));
            })
          )
      );
    }

    /* ---------------- list ---------------- */
    function fitDeliveryList() {
      const items = Array.from(list.querySelectorAll(".dl-item"));
      const panel = list.closest(".delivery-list-card");
      if (panel) panel.classList.toggle("is-empty", items.length === 0);
      list.classList.remove("has-overflow");
      list.removeAttribute("tabindex");
      list.removeAttribute("aria-label");
      if (items.length > 0 && list.scrollHeight > list.clientHeight + 1) {
        list.classList.add("has-overflow");
        list.tabIndex = 0;
        list.setAttribute("aria-label", "Deliveries on the Map; scroll to see more deliveries");
      }
    }

    window.addEventListener("resize", () => window.requestAnimationFrame(fitDeliveryList), { passive: true });

    function render() {
      clearMiniMaps();
      tripControls.clear();
      list.querySelectorAll(".dl-item").forEach((n) => n.remove());
      if (!trips.length && tripsLoadState === "loading" && window.Portal && typeof window.Portal.renderSkeletonCards === "function") {
        empty.hidden = true;
        window.Portal.renderSkeletonCards(list, 3, "Loading deliveries…");
        return;
      }
      if (window.Portal && typeof window.Portal.clearSkeletonCards === "function") {
        window.Portal.clearSkeletonCards(list);
      }
      empty.hidden = trips.length > 0;
      list.setAttribute("aria-busy", "false");
      if (!trips.length) {
        empty.className = "empty-note";
        if (tripsLoadState === "loading") {
          empty.innerHTML = '<span class="apuya-loading-message" role="status"><span class="apuya-loading-spinner" aria-hidden="true"></span>Loading deliveries…</span>';
          list.setAttribute("aria-busy", "true");
        } else if (tripsLoadState === "error") {
          empty.innerHTML = 'Could not load delivery records. <button class="apuya-table-retry" type="button" data-delivery-retry>Retry</button>';
        } else if (tripsLoadState === "disconnected") {
          empty.textContent = "Connect the Apuya DSS database to view delivery records.";
        } else {
          empty.textContent = "No deliveries yet. Add one using the form.";
        }
      }

      const noMatch = document.getElementById("deliveryNoMatch");
      trips.forEach((t) => {
        const item = el("article", "dl-item");
        item.dataset.id = t.id;
        item.dataset.filterItem = "";
        item.dataset.branches = [branchKeyOf(t.from), branchKeyOf(t.to)].filter(Boolean).join("|");
        const content = el("div", "dl-item-content");

        const head = el("div", "dl-item-head");
        head.appendChild(el("div", "dl-route", t.from + " \u2192 " + t.to));
        const badge = el("span", "badge " + MAP_STATUS[t.status].badge, MAP_STATUS[t.status].label);
        head.appendChild(badge);
        content.appendChild(head);

        const line = (label, value) => {
          const p = el("div", "dl-line");
          p.appendChild(el("strong", null, label + ": "));
          p.appendChild(document.createTextNode(value));
          content.appendChild(p);
          return p;
        };
        line("Trip", t.id);
        line("Vehicle use", Fleet.vehicleLabel(t));
        line("Plate number", t.plate);
        line("Rider", t.driver);

        const pick = el("div", "dl-line dl-pick");
        pick.appendChild(el("strong", null, "Empty tanks: "));
        if (t.approved && t.empties > 0) {
          pick.appendChild(el("span", "badge badge-green", t.empties + " picked up \u00B7 shown on map"));
        } else if (t.approved) {
          pick.appendChild(el("span", "badge badge-gray", "Approved \u00B7 none returned"));
        } else {
          pick.appendChild(el("span", "badge badge-orange", "Not on map yet \u00B7 waiting for approval"));
        }
        content.appendChild(pick);

        const controls = el("div", "dl-controls");

        const sel = el("select", "select");
        sel.setAttribute("aria-label", "Delivery status");
        Object.keys(MAP_STATUS).forEach((k) => sel.appendChild(new Option(MAP_STATUS[k].label, k)));
        sel.value = t.status;

        const prog = el("div", "dl-progress");
        prog.tabIndex = 0;
        const meter = el("progress", "dl-progress-meter");
        meter.max = 100;
        meter.setAttribute("aria-label", "Progress along the route");
        const distance = el("span", "dl-distance");
        const demoStatus = el("span", "dl-demo-status");
        prog.append(meter, distance, demoStatus);

        const demoButton = el("button", "dl-mini-btn", "Start demo");
        demoButton.type = "button";
        demoButton.title = "Play the route at 1 km per second";
        demoButton.addEventListener("click", () => {
          if (routeView(t)?.running) {
            demos.delete(t.id);
            paintTrip(t, routeView(t));
          } else {
            startDemo(t);
          }
        });
        tripControls.set(t.id, { meter, distance, demoStatus, demoButton });
        updateTripControls(t, routeView(t));

        sel.addEventListener("change", () => {
          demos.delete(t.id);
          t.status = sel.value;
          t.progress = Fleet.progressForStatus(t.status, t.progress);
          if (t.status === "closed" && !t.timeOut) t.timeOut = nowHM();
          badge.className = "badge " + MAP_STATUS[t.status].badge;
          badge.textContent = MAP_STATUS[t.status].label;
          drawTrip(t);
          scheduleSave(t);
          updateCount();
          if (t.status === "enroute") startDemo(t);
        });

        const locBtn = el("button", "dl-mini-btn", "Locate");
        locBtn.type = "button";
        locBtn.addEventListener("click", () => locate(t));

        const tripLink = el("a", "dl-mini-btn dl-link", "Open in Trip table");
        tripLink.href = "inventory-tanks.html#tripTitle";

        const delBtn = el("button", "dl-mini-btn danger", "Remove");
        delBtn.type = "button";
        delBtn.addEventListener("click", async () => {
          const yes = await Portal.confirm({
            title: "Remove trip " + t.id + "?",
            body: "It will be removed from the map and from the Trip & Logistics Accountability table.",
            confirmText: "Remove",
          });
          if (!yes) return;
          try {
            await Data.trips.remove(t.id);
            removeLayers(t.id);
            demos.delete(t.id);
            trips = trips.filter((x) => x.id !== t.id);
            render();
            Portal.toast("Trip removed.");
          } catch (err) {
            fail(err, "remove the trip");
          }
        });

        controls.append(sel, prog, demoButton, locBtn, tripLink, delBtn);
        content.appendChild(controls);

        const preview = el("aside", "dl-route-preview");
        preview.setAttribute("aria-label", "Live route preview: " + t.from + " to " + t.to);
        preview.setAttribute("aria-hidden", "true");
        const previewHead = el("div", "dl-route-preview-head");
        previewHead.appendChild(el("strong", null, "Live route"));
        const previewProgress = el("span", "dl-map-progress");
        previewHead.appendChild(previewProgress);
        const miniMap = el("div", "dl-mini-map");
        miniMap.setAttribute("aria-hidden", "true");
        const attribution = el("span", "dl-map-attribution", "© OpenStreetMap");
        preview.append(previewHead, miniMap, attribution);

        const showPreview = () => showRoutePreview(prog, preview, miniMaps[t.id]);
        const hidePreview = () => {
          if (activePreview?.panel === preview) hideRoutePreview();
        };
        prog.addEventListener("pointerenter", showPreview);
        prog.addEventListener("pointerleave", (event) => {
          if (event.pointerType !== "touch" && document.activeElement !== prog) hidePreview();
        });
        prog.addEventListener("focus", showPreview);
        prog.addEventListener("blur", hidePreview);
        prog.addEventListener("click", showPreview);

        item.appendChild(content);
        routePreviews.appendChild(preview);
        if (noMatch && noMatch.parentNode === list) list.insertBefore(item, noMatch);
        else list.appendChild(item);
        initMiniMap(t, miniMap, previewProgress);
      });
      applyDeliveryFilters();
      fitDeliveryList();
      updateCount();
    }

    function applyDeliveryFilters(override) {
      const branchControl = document.getElementById("apuyaBranch");
      const searchControl = document.getElementById("pageSearch");
      const branchKey = branchKeyOf(override && override.branch !== undefined ? override.branch : (branchControl ? branchControl.value : ""));
      const q = String(override && override.search !== undefined ? override.search : (searchControl ? searchControl.value : "")).trim().toLowerCase();
      const items = Array.from(list.querySelectorAll(".dl-item[data-filter-item]"));
      let anyVisible = false;
      items.forEach((item) => {
        const branches = String(item.dataset.branches || "").split("|").filter(Boolean);
        const branchMatch = !branchKey || branches.includes(branchKey);
        const searchMatch = !q || item.textContent.toLowerCase().includes(q);
        const visible = branchMatch && searchMatch;
        item.hidden = !visible;
        if (visible) anyVisible = true;
      });
      const noMatch = document.getElementById("deliveryNoMatch");
      if (noMatch) noMatch.hidden = !items.length || anyVisible || (!q && !branchKey);
    }

    function updateCount() {
      const active = trips.filter((t) => t.status !== "closed").length;
      countChip.textContent = active + " Active " + (active === 1 ? "Delivery" : "Deliveries");
      if (vehicleCount) {
        vehicleCount.textContent = trips.length
          ? trips.length + " vehicle " + (trips.length === 1 ? "marker" : "markers") + " on map · " + active + " active"
          : "No vehicles on map yet · Add a delivery below to begin tracking.";
      }
      const showVehiclesButton = getShowVehiclesButton();
      if (showVehiclesButton) showVehiclesButton.disabled = trips.length === 0;
    }

    /* ---------------- add delivery ---------------- */
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      showError("");
      if (!window.Data || Data.mode !== "supabase" || !Data.client) {
        return showError("The Apuya DSS database is not connected. Delivery records cannot be saved offline.");
      }

      const rider = fRider.value.trim();
      const make = fMake.value.trim();
      const plate = fPlate.value.replace(/[\s-]/g, "").toUpperCase();
      const fullRaw = fFull.value.trim();
      const full = fullRaw === "" ? 0 : Number(fullRaw);
      const from = fFrom.value;
      const to = fTo.value;

      if (!rider) return showError("Please enter the rider's name.");
      if (!make) return showError("Please enter the vehicle brand or model (e.g. Isuzu).");
      if (!/^[A-Z0-9]{5,8}$/.test(plate)) return showError("Plate number must be 5 to 8 letters/numbers (e.g. NX3J79).");
      if (!Number.isInteger(full) || full < 0) return showError("Full goods must be a whole number (0 or more).");
      if (from === to) return showError("From and To must be different places.");
      if (trips.some((t) => t.plate === plate && t.status !== "closed")) {
        return showError("A delivery with plate " + plate + " is already active. Remove or complete it first.");
      }

      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      submit.textContent = "Finding route\u2026";

      let t = {
        id: null,
        driver: rider,
        type: fType.value,
        make: make,
        plate: plate,
        from: from,
        to: to,
        full: full,
        empties: null,
        timeIn: nowHM(),
        timeOut: "",
        status: "pending",
        progress: 0,
        approved: false,
        route: null,
      };
      await Fleet.ensureRoute(t);
      const road = t.road;
      try {
        t = await Data.trips.save(t);
      } catch (err) {
        submit.disabled = false;
        submit.textContent = "Add Rider to Map";
        return showError("Couldn't save the delivery: " + (err && err.message ? err.message : "please try again"));
      }
      trips.unshift(t);
      Data.log("Added trip " + t.id + " \u2014 " + t.from + " \u2192 " + t.to + " (" + Fleet.vehicleLabel(t) + ", " + t.plate + ")");
      drawTrip(t);
      render();
      startDemo(t);

      submit.disabled = false;
      submit.textContent = "Add Rider to Map";
      form.reset();
      fFrom.value = "Daet";
      fTo.value = "Jose Panganiban";

      Portal.toast(
        "Rider added: " + Fleet.vehicleLabel(t) + ", " + plate + ". Also listed as " + t.id + " in the Trip table." +
          (road ? "" : " Route shown as a straight line (offline).")
      );
      locate(t);
    });

    async function loadDeliveryTrips() {
      if (tripsLoading) {
        tripsRefreshQueued = true;
        return;
      }
      tripsLoading = true;
      if (!window.Data || Data.mode !== "supabase" || !Data.client) {
        trips = [];
        tripsLoadState = "disconnected";
        tripsRefreshQueued = false;
        tripsLoading = false;
        showError("The Apuya DSS database is not connected. Delivery data is unavailable until the connection is restored.");
        form.querySelectorAll("input, select, button[type='submit']").forEach((control) => { control.disabled = true; });
        render();
        return;
      }
      tripsLoadState = "loading";
      if (!trips.length) render();
      try {
        trips = await Data.trips.list();
        const byId = new Map(trips.map((trip) => [trip.id, trip]));
        for (const [id, demo] of demos) {
          const trip = byId.get(id);
          if (!trip || trip.from !== demo.from || trip.to !== demo.to) demos.delete(id);
        }
        tripsLoadState = "ready";
        showError("");
        redrawAll();
      } catch (err) {
        tripsLoadState = trips.length ? "ready" : "error";
        showError("Could not refresh delivery records. Check the connection and retry.");
        if (tripsRealtimeStatus !== "SUBSCRIBED") startTripsFallbackPolling();
        console.warn("[APUYA] Could not load deliveries:", err);
      } finally {
        tripsLoading = false;
        render();
        if (tripsRefreshQueued) {
          tripsRefreshQueued = false;
          void loadDeliveryTrips();
        }
      }
    }

    list.addEventListener("click", (event) => {
      if (event.target.closest("[data-delivery-retry]")) void loadDeliveryTrips();
    });

    await Data.ready; // signed-in + role check (Supabase mode)
    if (window.Access && !Access.can("trip_accountability")) return; // this role has no delivery access
    await loadDeliveryTrips();
    loadRoutes();

    // Live updates: riders, approvals and pickups from other devices / tabs.
    if (Data.mode === "supabase" && Data.client) {
      stopTripUpdates = Data.trips.subscribe(() => { void loadDeliveryTrips(); }, (status) => {
        tripsRealtimeStatus = status;
        if (status === "SUBSCRIBED") {
          stopTripsFallbackPolling();
          showError("");
          void loadDeliveryTrips(); // Reconcile changes that may have arrived during a disconnect.
        } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
          showError("Live trip sync is reconnecting. Checking the DSS database every 30 seconds meanwhile.");
          void loadDeliveryTrips();
          startTripsFallbackPolling();
        }
      });
    }

    const onDeliveryFilters = (event) => {
      applyDeliveryFilters(event.detail || null);
      fitDeliveryList();
    };
    const onDeliverySearch = () => {
      applyDeliveryFilters();
      fitDeliveryList();
    };
    const deliverySearchEl = document.getElementById("pageSearch");
    document.addEventListener("apuya:filters-applied", onDeliveryFilters);
    if (deliverySearchEl) deliverySearchEl.addEventListener("input", onDeliverySearch);

    const onDeliveryVisibility = () => {
      if (!document.hidden) void loadDeliveryTrips();
    };
    const onDeliveryImsRefresh = () => { void loadDeliveryTrips(); };
    document.addEventListener("visibilitychange", onDeliveryVisibility);
    window.addEventListener("apuya:ims-refresh", onDeliveryImsRefresh);
    window.addEventListener("pagehide", () => {
      stopTripsFallbackPolling();
      stopTripUpdates();
      cancelAnimationFrame(demoFrame);
      document.removeEventListener("apuya:filters-applied", onDeliveryFilters);
      if (deliverySearchEl) deliverySearchEl.removeEventListener("input", onDeliverySearch);
      document.removeEventListener("visibilitychange", onDeliveryVisibility);
      window.removeEventListener("apuya:ims-refresh", onDeliveryImsRefresh);
    }, { once: true });

    // Arrived from the Trip table ("View on map"): zoom to that trip.
    const wanted = new URLSearchParams(window.location.search).get("trip");
    const target = wanted && trips.find((x) => x.id === wanted);
    if (target) window.setTimeout(() => locate(target), 600);
  });
})();
