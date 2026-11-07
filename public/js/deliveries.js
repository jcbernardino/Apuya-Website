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

    Object.keys(Fleet.PLACES).forEach((name) => {
      fFrom.appendChild(new Option(name, name));
      fTo.appendChild(new Option(name, name));
    });
    fFrom.value = "Daet";
    fTo.value = "Jose Panganiban";

    let trips = [];
    const layers = {}; // trip id -> layerGroup + marker
    const saveTimers = {};

    function fail(err, what) {
      console.error("[APUYA] " + what + ":", err);
      Portal.toast("Couldn't " + what + ": " + (err && err.message ? err.message : "please try again"), 5200);
    }

    // Saves are debounced so dragging the progress slider doesn't hit the database on every pixel.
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

    /* ---------------- map legend ---------------- */
    if (map && host && !host.querySelector(".map-legend")) {
      const legend = el("div", "map-legend");
      legend.innerHTML =
        '<span class="lg"><i class="lg-dot" style="background:#00857e"></i>Rider on the way</span>' +
        '<span class="lg"><i class="lg-dot" style="background:#e28003"></i>Loading</span>' +
        '<span class="lg"><i class="lg-dot" style="background:#6b7f7d"></i>Delivered</span>' +
        '<span class="lg"><i class="lg-dot lg-tank"></i>Empty tanks picked up (approved)</span>';
      host.appendChild(legend);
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
      row("Status", MAP_STATUS[t.status].label + " (" + Math.round(t.progress) + "%)");
      row("Full goods", String(t.full));
      if (t.approved && t.empties > 0) row("Empty tanks", t.empties + " picked up (approved)");
      else row("Empty tanks", t.empties == null ? "not recorded yet" : t.empties + " recorded, waiting for approval");
      return box;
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

    function drawTrip(t) {
      if (!map || !window.L) return;
      removeLayers(t.id);

      const route = Fleet.routeOf(t);
      const group = L.layerGroup().addTo(map);
      const st = MAP_STATUS[t.status];

      L.polyline(route, { color: "#0a6b65", weight: 4, opacity: 0.35, dashArray: "8 8" }).addTo(group);

      const here = Fleet.pointAt(route, t.progress);
      const done = route.slice(0, here.index + 1).concat([here.pos]);
      L.polyline(done, { color: "#00857e", weight: 5, opacity: 0.95 }).addTo(group);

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
      const marker = L.marker(here.pos, { icon: icon, title: Fleet.vehicleLabel(t) + " - " + t.plate, zIndexOffset: 1000 })
        .bindPopup(popupContent(t))
        .bindTooltip(t.plate, { permanent: true, direction: "right", offset: [16, -22], className: "rider-tip" })
        .addTo(group);

      layers[t.id] = { group: group, marker: marker };
    }

    function redrawAll() {
      Object.keys(layers).forEach(removeLayers);
      trips.forEach(drawTrip);
    }

    function locate(t) {
      if (!map || !layers[t.id]) return;
      if (host) host.scrollIntoView({ behavior: "smooth", block: "center" });
      map.flyToBounds(L.latLngBounds(Fleet.routeOf(t)), { padding: [50, 50], maxZoom: 12 });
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
    function render() {
      list.querySelectorAll(".dl-item").forEach((n) => n.remove());
      empty.hidden = trips.length > 0;

      trips.forEach((t) => {
        const item = el("article", "dl-item");
        item.dataset.id = t.id;

        const head = el("div", "dl-item-head");
        head.appendChild(el("div", "dl-route", t.from + " \u2192 " + t.to));
        const badge = el("span", "badge " + MAP_STATUS[t.status].badge, MAP_STATUS[t.status].label);
        head.appendChild(badge);
        item.appendChild(head);

        const line = (label, value) => {
          const p = el("div", "dl-line");
          p.appendChild(el("strong", null, label + ": "));
          p.appendChild(document.createTextNode(value));
          item.appendChild(p);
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
        item.appendChild(pick);

        const controls = el("div", "dl-controls");

        const sel = el("select", "select");
        sel.setAttribute("aria-label", "Delivery status");
        Object.keys(MAP_STATUS).forEach((k) => sel.appendChild(new Option(MAP_STATUS[k].label, k)));
        sel.value = t.status;

        const prog = el("label", "dl-progress");
        const range = el("input");
        range.type = "range";
        range.min = "0";
        range.max = "100";
        range.step = "1";
        range.value = String(Math.round(t.progress));
        range.setAttribute("aria-label", "Progress along the route");
        const pct = el("span", null, Math.round(t.progress) + "%");
        prog.append(range, pct);

        function apply() {
          t.status = Fleet.statusForProgress(t.progress);
          if (t.status === "closed" && !t.timeOut) t.timeOut = nowHM();
          sel.value = t.status;
          range.value = String(Math.round(t.progress));
          pct.textContent = Math.round(t.progress) + "%";
          badge.className = "badge " + MAP_STATUS[t.status].badge;
          badge.textContent = MAP_STATUS[t.status].label;
          drawTrip(t);
          scheduleSave(t);
          updateCount();
        }

        sel.addEventListener("change", () => {
          t.progress = Fleet.progressForStatus(sel.value, t.progress);
          apply();
        });
        range.addEventListener("input", () => {
          t.progress = Number(range.value);
          apply();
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
            trips = trips.filter((x) => x.id !== t.id);
            render();
            Portal.toast("Trip removed.");
          } catch (err) {
            fail(err, "remove the trip");
          }
        });

        controls.append(sel, prog, locBtn, tripLink, delBtn);
        item.appendChild(controls);
        list.appendChild(item);
      });
      updateCount();
    }

    function updateCount() {
      const active = trips.filter((t) => t.status !== "closed").length;
      countChip.textContent = active + " Active " + (active === 1 ? "Delivery" : "Deliveries");
    }

    /* ---------------- add delivery ---------------- */
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      showError("");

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

    await Data.ready; // signed-in + role check (Supabase mode)
    if (window.Access && !Access.can("trip_accountability")) return; // this role has no delivery access
    try {
      trips = await Data.trips.list();
    } catch (err) {
      fail(err, "load the deliveries");
    }

    trips.forEach(drawTrip);
    render();
    loadRoutes();

    // Live updates: riders, approvals and pickups from other devices / tabs.
    Data.trips.subscribe(async () => {
      try {
        trips = await Data.trips.list();
        redrawAll();
        render();
      } catch (err) {
        console.error("[APUYA] refresh failed:", err);
      }
    });

    // Arrived from the Trip table ("View on map"): zoom to that trip.
    const wanted = new URLSearchParams(window.location.search).get("trip");
    const target = wanted && trips.find((x) => x.id === wanted);
    if (target) window.setTimeout(() => locate(target), 600);
  });
})();
