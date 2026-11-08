// APUYA: DSS - Inventory & Tank Monitoring page.
// Data-holder mode: sample records are shown and every add / edit is kept in this
// browser (localStorage) until the IMS integration is live.

(function () {
  "use strict";

  const PRODUCTS = ["5kg", "11kg", "22kg", "50kg"];
  const BRANCHES = ["Daet", "Basud", "San Lorenzo Ruiz", "San Roque", "Magang", "Pambuhan", "Alawihao"];
  const TANK_STATUS = {
    full: { label: "Full", badge: "badge-green", color: "#05d77f" },
    empty: { label: "Empty", badge: "badge-gray", color: "#e28003" },
    defective: { label: "Defective", badge: "badge-red", color: "#e30404" },
  };
  const ICON = (name, size) =>
    '<svg class="icon" width="' + size + '" height="' + size + '" aria-hidden="true"><use href="#icon-' + name + '"></use></svg>';

  /* ---------------- data (Supabase, or this browser in demo mode) ---------------- */
  let inventory = [];
  let tanks = [];
  let trips = [];

  function fail(err, what) {
    console.error("[APUYA] " + what + ":", err);
    const msg = err && err.message ? err.message : "please try again";
    Portal.toast("Couldn't " + what + ": " + msg, 5200);
  }

  /* ---------------- helpers ---------------- */
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function td(content, cls) {
    const c = el("td", cls || "");
    if (content instanceof Node) c.appendChild(content);
    else c.textContent = content;
    return c;
  }

  function badge(text, cls) {
    return el("span", "badge " + cls, text);
  }

  function num(n) {
    return Number(n).toLocaleString("en-US");
  }

  // Critical: under half the safety level. Watch: under the safety level.
  function stockStatus(r) {
    if (r.remaining < r.safety * 0.5) return { key: "critical", label: "Critical", badge: "badge-red", tone: "tone-red", bar: "red" };
    if (r.remaining < r.safety) return { key: "watch", label: "Watch", badge: "badge-orange", tone: "tone-orange", bar: "orange" };
    return { key: "good", label: "Good", badge: "badge-green", tone: "tone-green", bar: "green" };
  }

  function fmtUpdated(ts) {
    const d = new Date(ts);
    const now = new Date();
    const hm = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    const dayStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diffDays = Math.round((dayStart(now) - dayStart(d)) / 86400000);
    if (diffDays <= 0) return "Today " + hm;
    if (diffDays === 1) return "Yesterday";
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }

  function iconBtn(name, label, cls, onClick) {
    const b = el("button", "icon-mini" + (cls ? " " + cls : ""));
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.title = label;
    b.innerHTML = ICON(name, 15);
    b.addEventListener("click", onClick);
    return b;
  }

  /* ---------------- generic form dialog ---------------- */
  // fields: [{ key, label, type: "text"|"number"|"select"|"time", options, list, required, min, placeholder, wide }]
  function openForm(opts) {
    const prev = document.activeElement;
    const backdrop = el("div", "modal-backdrop");
    const modal = el("form", "modal modal-form");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "fmTitle");
    modal.noValidate = true;

    const h = el("h2", null, opts.title);
    h.id = "fmTitle";
    modal.appendChild(h);
    if (opts.note) modal.appendChild(el("p", null, opts.note));

    const grid = el("div", "fm-grid");
    const inputs = {};
    opts.fields.forEach((f, i) => {
      const wrap = el("label", "fm-field");
      wrap.appendChild(el("span", null, f.label));
      let input;
      if (f.type === "select") {
        input = el("select");
        f.options.forEach((o) => {
          const value = typeof o === "string" ? o : o.value;
          const label = typeof o === "string" ? o : o.label;
          input.appendChild(new Option(label, value));
        });
      } else {
        input = el("input");
        input.type = f.type || "text";
        if (f.type === "number") {
          input.min = f.min != null ? String(f.min) : "0";
          input.step = "1";
        }
        if (f.placeholder) input.placeholder = f.placeholder;
        if (f.maxlength) input.maxLength = f.maxlength;
        if (f.list) {
          const dl = el("datalist");
          dl.id = "fmList" + i;
          f.list.forEach((v) => dl.appendChild(new Option(v, v)));
          wrap.appendChild(dl);
          input.setAttribute("list", dl.id);
        }
        input.autocomplete = "off";
      }
      const v = opts.values ? opts.values[f.key] : "";
      input.value = v == null ? "" : String(v);
      if (f.readonly) input.disabled = true;
      inputs[f.key] = input;
      wrap.appendChild(input);
      grid.appendChild(wrap);
    });
    const err = el("p", "fm-error");
    err.setAttribute("role", "alert");
    err.hidden = true;
    grid.appendChild(err);
    modal.appendChild(grid);

    const actions = el("div", "modal-actions");
    const cancel = el("button", "btn-ghost", "Cancel");
    cancel.type = "button";
    const ok = el("button", "btn", opts.confirmText || "Save");
    ok.type = "submit";
    actions.append(cancel, ok);
    modal.appendChild(actions);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    const first = opts.fields.findIndex((f) => !f.readonly);
    if (first >= 0) inputs[opts.fields[first].key].focus();

    function close() {
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      if (prev && prev.focus) prev.focus();
    }
    function onKey(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }
    document.addEventListener("keydown", onKey, true);
    cancel.addEventListener("click", close);
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) close();
    });

    modal.addEventListener("submit", (e) => {
      e.preventDefault();
      const out = {};
      for (const f of opts.fields) {
        let v = inputs[f.key].value.trim();
        if (f.type === "number") {
          if (v === "") {
            if (f.required === false) {
              out[f.key] = null;
              continue;
            }
            err.textContent = f.label + " is required.";
            err.hidden = false;
            inputs[f.key].focus();
            return;
          }
          const n = Number(v);
          if (!Number.isFinite(n) || n < (f.min != null ? f.min : 0) || !Number.isInteger(n)) {
            err.textContent = f.label + " must be a whole number" + (f.min ? " of " + f.min + " or more." : " (0 or more).");
            err.hidden = false;
            inputs[f.key].focus();
            return;
          }
          out[f.key] = n;
        } else {
          if (f.required !== false && v === "" && f.type !== "time") {
            err.textContent = f.label + " is required.";
            err.hidden = false;
            inputs[f.key].focus();
            return;
          }
          out[f.key] = v;
        }
      }
      const problem = opts.validate ? opts.validate(out) : "";
      if (problem) {
        err.textContent = problem;
        err.hidden = false;
        return;
      }
      opts.onSave(out);
      close();
    });
  }

  function emptyRow(colspan, text) {
    const tr = el("tr");
    const c = el("td", "muted ta-center", text);
    c.colSpan = colspan;
    tr.appendChild(c);
    return tr;
  }

  /* ---------------- inventory ---------------- */
  function renderInventory() {
    const body = document.getElementById("invBody");
    const bullets = document.getElementById("bulletList");
    body.replaceChildren();
    bullets.querySelectorAll(".bullet-row").forEach((n) => n.remove());

    if (inventory.length === 0) body.appendChild(emptyRow(8, "No stock records yet. Use \u201CAdd Stock Record\u201D."));

    inventory.forEach((r) => {
      const st = stockStatus(r);

      const tr = el("tr");
      tr.setAttribute("data-filter-item", "");
      tr.append(
        td(r.product, "strong"),
        td(r.branch),
        td(num(r.beginning)),
        td(num(r.additional)),
        td(num(r.remaining), st.tone),
        td(num(r.safety)),
        td(badge(st.label, st.badge), "ta-center")
      );
      const actions = el("div", "row-btns");
      actions.append(
        iconBtn("edit", "Edit " + r.product + " stock at " + r.branch, "", () => editStock(r)),
        iconBtn("trash", "Remove " + r.product + " stock at " + r.branch, "danger", () => removeStock(r))
      );
      tr.appendChild(td(actions, "ta-center"));
      body.appendChild(tr);

      const scale = Math.max(r.remaining, r.safety) * 1.25 || 1;
      const row = el("div", "bullet-row");
      row.setAttribute("data-filter-item", "");
      const head = el("div", "bullet-head");
      head.append(el("span", null, r.branch + " \u00B7 " + r.product), el("span", null, num(r.remaining) + " / " + num(r.safety) + " safety"));
      const track = el("div", "bullet-track");
      const fill = el("span", "bullet-fill " + st.bar);
      fill.style.width = Math.min(100, (r.remaining / scale) * 100) + "%";
      const tick = el("span", "bullet-tick");
      tick.style.left = "calc(" + Math.min(100, (r.safety / scale) * 100) + "% - 1px)";
      tick.title = "Safety level: " + num(r.safety);
      track.append(fill, tick);
      row.append(head, track);
      bullets.insertBefore(row, bullets.querySelector(".empty-note"));
    });

    document.getElementById("invEmpty").hidden = true;
  }

  async function refreshInventory() {
    try {
      inventory = await Data.inventory.list();
      renderInventory();
    } catch (err) {
      fail(err, "load the stock records");
    }
  }

  function stockFields(lockKeys) {
    return [
      { key: "product", label: "Product", type: "select", options: PRODUCTS, readonly: lockKeys },
      { key: "branch", label: "Branch", type: "text", list: BRANCHES, placeholder: "e.g. Daet", maxlength: 40, readonly: lockKeys },
      { key: "beginning", label: "Beginning stock", type: "number" },
      { key: "additional", label: "Additional stock", type: "number" },
      { key: "remaining", label: "Remaining stock", type: "number" },
      { key: "safety", label: "Safety level", type: "number", min: 1 },
    ];
  }

  function addStock() {
    openForm({
      title: "Add Stock Record",
      note: "Enter the stock count for one product at one branch. If that product and branch already exist, its record is updated.",
      fields: stockFields(false),
      values: { product: "11kg", branch: "", beginning: "", additional: "0", remaining: "", safety: "" },
      confirmText: "Save Record",
      onSave: async (v) => {
        try {
          const existing = inventory.find(
            (r) => r.product === v.product && r.branch.toLowerCase() === v.branch.toLowerCase()
          );
          if (existing) {
            Object.assign(existing, v, { branch: existing.branch });
            await Data.inventory.save(existing);
            Data.log("Updated stock \u2014 " + v.product + " at " + existing.branch + " (remaining " + v.remaining + ")");
            Portal.toast("Updated " + v.product + " stock at " + existing.branch + ".");
          } else {
            const saved = await Data.inventory.save(v);
            inventory.push(saved);
            Data.log("Added stock record \u2014 " + v.product + " at " + v.branch + " (remaining " + v.remaining + ")");
            Portal.toast("Added " + v.product + " stock at " + v.branch + ".");
          }
          renderInventory();
        } catch (err) {
          fail(err, "save the stock record");
          refreshInventory();
        }
      },
    });
  }

  function editStock(r) {
    openForm({
      title: "Edit Stock \u2014 " + r.product + " \u00B7 " + r.branch,
      fields: stockFields(true),
      values: r,
      onSave: async (v) => {
        try {
          r.beginning = v.beginning;
          r.additional = v.additional;
          r.remaining = v.remaining;
          r.safety = v.safety;
          await Data.inventory.save(r);
          Data.log("Updated stock \u2014 " + r.product + " at " + r.branch + " (remaining " + r.remaining + ")");
          renderInventory();
          Portal.toast("Stock updated.");
        } catch (err) {
          fail(err, "update the stock record");
          refreshInventory();
        }
      },
    });
  }

  async function removeStock(r) {
    const yes = await Portal.confirm({
      title: "Remove this stock record?",
      body: r.product + " stock at " + r.branch + " will be removed from the list.",
      confirmText: "Remove",
    });
    if (!yes) return;
    try {
      await Data.inventory.remove(r.id);
      Data.log("Removed stock record \u2014 " + r.product + " at " + r.branch);
      inventory = inventory.filter((x) => x.id !== r.id);
      renderInventory();
      Portal.toast("Stock record removed.");
    } catch (err) {
      fail(err, "remove the stock record");
    }
  }

  /* ---------------- tanks ---------------- */
  function renderDonut() {
    const host = document.getElementById("fleetDonut");
    const legend = document.getElementById("fleetLegend");
    const total = tanks.length;
    const counts = { full: 0, empty: 0, defective: 0 };
    tanks.forEach((tank) => (counts[tank.status] += 1));

    const NS = "http://www.w3.org/2000/svg";
    const radius = 78;
    const circumference = 2 * Math.PI * radius;
    let svg = host.querySelector("svg");

    if (!svg) {
      svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 200 200");

      const track = document.createElementNS(NS, "circle");
      track.setAttribute("class", "donut-track");
      track.setAttribute("cx", "100");
      track.setAttribute("cy", "100");
      track.setAttribute("r", String(radius));
      track.setAttribute("fill", "none");
      track.setAttribute("stroke", "#e3e6e6");
      track.setAttribute("stroke-width", "30");
      track.setAttribute("stroke-dasharray", circumference + " 0");
      track.setAttribute("transform", "rotate(-90 100 100)");
      svg.appendChild(track);

      ["full", "empty", "defective"].forEach((status) => {
        const segment = document.createElementNS(NS, "circle");
        segment.setAttribute("class", "donut-ring");
        segment.setAttribute("data-status", status);
        segment.setAttribute("cx", "100");
        segment.setAttribute("cy", "100");
        segment.setAttribute("r", String(radius));
        segment.setAttribute("fill", "none");
        segment.setAttribute("stroke", TANK_STATUS[status].color);
        segment.setAttribute("stroke-width", "30");
        segment.setAttribute("stroke-dasharray", "0 " + circumference);
        segment.setAttribute("stroke-dashoffset", "0");
        segment.setAttribute("transform", "rotate(-90 100 100)");
        svg.appendChild(segment);
      });

      const big = document.createElementNS(NS, "text");
      big.setAttribute("class", "donut-total");
      big.setAttribute("x", "100");
      big.setAttribute("y", "102");

      const sub = document.createElementNS(NS, "text");
      sub.setAttribute("class", "donut-sub");
      sub.setAttribute("x", "100");
      sub.setAttribute("y", "120");
      svg.append(big, sub);
      host.replaceChildren(svg);
      // Establish the zero-length segments before setting their first values.
      void svg.getBoundingClientRect();
    }

    let offset = 0;
    ["full", "empty", "defective"].forEach((status) => {
      const length = total ? (counts[status] / total) * circumference : 0;
      const dash = length ? Math.max(0, length - 1.5) : 0;
      const segment = svg.querySelector('[data-status="' + status + '"]');
      segment.style.strokeDasharray = dash + " " + (circumference - dash);
      segment.style.strokeDashoffset = String(-offset);
      offset += length;
    });

    svg.querySelector(".donut-total").textContent = String(total);
    svg.querySelector(".donut-sub").textContent = total === 1 ? "TANK" : "TANKS";

    legend.replaceChildren();
    const summary = [];
    ["full", "empty", "defective"].forEach((status) => {
      const pct = total ? Math.round((counts[status] / total) * 100) : 0;
      const item = el("li");
      const dot = el("span", "dot");
      dot.style.background = TANK_STATUS[status].color;
      item.append(dot, document.createTextNode(TANK_STATUS[status].label + " \u2014 " + pct + "% (" + counts[status] + ")"));
      legend.appendChild(item);
      summary.push(TANK_STATUS[status].label + " " + pct + " percent");
    });
    host.setAttribute("aria-label", "Tank fleet status: " + summary.join(", "));
  }

  function renderTanks() {
    const body = document.getElementById("tankBody");
    body.replaceChildren();
    if (tanks.length === 0) body.appendChild(emptyRow(6, "No tanks yet. Use \u201CAdd Tank\u201D."));

    tanks.forEach((t) => {
      const tr = el("tr");
      tr.setAttribute("data-filter-item", "");

      const sel = el("select", "tank-select");
      sel.setAttribute("aria-label", "Change status of " + t.id);
      Object.keys(TANK_STATUS).forEach((k) => sel.appendChild(new Option(TANK_STATUS[k].label, k)));
      sel.value = t.status;
      const statusCell = td(badge(TANK_STATUS[t.status].label, TANK_STATUS[t.status].badge), "ta-center");
      const updatedCell = td(fmtUpdated(t.updated));

      sel.addEventListener("change", async () => {
        const previousStatus = t.status;
        const previousUpdated = t.updated;
        t.status = sel.value;
        t.updated = Date.now();
        statusCell.replaceChildren(badge(TANK_STATUS[t.status].label, TANK_STATUS[t.status].badge));
        updatedCell.textContent = fmtUpdated(t.updated);
        renderDonut();
        sel.disabled = true;

        try {
          await Data.tanks.save(t);
          Data.log("Marked tank " + t.id + " as " + TANK_STATUS[t.status].label + " (" + t.location + ")");
          Portal.toast(t.id + " marked " + TANK_STATUS[t.status].label + ".");
        } catch (err) {
          t.status = previousStatus;
          t.updated = previousUpdated;
          sel.value = previousStatus;
          statusCell.replaceChildren(badge(TANK_STATUS[t.status].label, TANK_STATUS[t.status].badge));
          updatedCell.textContent = fmtUpdated(t.updated);
          renderDonut();
          fail(err, "update the tank");
        } finally {
          sel.disabled = false;
        }
      });

      const actions = el("div", "row-btns");
      actions.append(sel, iconBtn("trash", "Remove " + t.id, "danger", () => removeTank(t)));

      tr.append(
        td(t.id, "strong"),
        td(t.size),
        statusCell,
        td(t.location),
        updatedCell,
        td(actions, "ta-center")
      );
      body.appendChild(tr);
    });
    renderDonut();
  }

  async function refreshTanks() {
    try {
      tanks = await Data.tanks.list();
      renderTanks();
    } catch (err) {
      fail(err, "load the tanks");
    }
  }

  function addTank() {
    openForm({
      title: "Add Tank",
      fields: [
        { key: "id", label: "Tank ID", type: "text", placeholder: "e.g. TK-0090", maxlength: 12 },
        { key: "size", label: "Size", type: "select", options: PRODUCTS },
        { key: "status", label: "Status", type: "select", options: Object.keys(TANK_STATUS).map((k) => ({ value: k, label: TANK_STATUS[k].label })) },
        { key: "location", label: "Location", type: "text", list: BRANCHES, placeholder: "e.g. Daet", maxlength: 40 },
      ],
      values: { id: "", size: "11kg", status: "full", location: "" },
      confirmText: "Add Tank",
      validate: (v) => {
        if (!/^[A-Za-z0-9-]{3,12}$/.test(v.id)) return "Tank ID must be 3 to 12 letters, numbers or dashes.";
        if (tanks.some((t) => t.id.toUpperCase() === v.id.toUpperCase())) return "Tank " + v.id.toUpperCase() + " is already on the list.";
        return "";
      },
      onSave: async (v) => {
        try {
          const saved = await Data.tanks.save({ id: v.id.toUpperCase(), size: v.size, status: v.status, location: v.location, updated: Date.now() });
          tanks.unshift(saved);
          Data.log("Added tank " + saved.id + " (" + saved.size + ", " + saved.location + ")");
          renderTanks();
          Portal.toast("Tank " + saved.id + " added.");
        } catch (err) {
          fail(err, "add the tank");
          refreshTanks();
        }
      },
    });
  }

  async function removeTank(t) {
    const yes = await Portal.confirm({
      title: "Remove " + t.id + "?",
      body: "This tank will be removed from the asset list and the fleet chart.",
      confirmText: "Remove",
    });
    if (!yes) return;
    try {
      await Data.tanks.remove(t.id);
      Data.log("Removed tank " + t.id);
      tanks = tanks.filter((x) => x.id !== t.id);
      renderTanks();
      Portal.toast("Tank removed.");
    } catch (err) {
      fail(err, "remove the tank");
    }
  }

  /* ---------------- trips (shared with the map) ---------------- */
  const PLACE_NAMES = Object.keys(Fleet.PLACES);
  const TRIP_STATUS = Fleet.TRIP_STATUS;

  function renderTrips() {
    const body = document.getElementById("tripBody");
    body.replaceChildren();
    if (trips.length === 0) body.appendChild(emptyRow(9, "No trips yet. Use \u201CAdd Trip\u201D."));

    trips.forEach((t) => {
      const st = TRIP_STATUS[t.status];
      const tr = el("tr");
      tr.setAttribute("data-filter-item", "");

      const vehicle = el("div");
      vehicle.appendChild(el("div", null, Fleet.vehicleLabel(t)));
      vehicle.appendChild(el("div", "sub", t.plate));

      let emptiesCell;
      if (t.empties == null) emptiesCell = td("--", "muted");
      else emptiesCell = td(String(t.empties), t.empties < t.full ? "tone-orange" : "tone-green");

      const actions = el("div", "row-btns");
      const approve = el("button", "btn-outline", "Approve");
      approve.type = "button";
      if (t.approved) {
        approve.disabled = true;
        approve.innerHTML = ICON("check", 13) + " Approved";
        approve.style.display = "inline-flex";
        approve.style.alignItems = "center";
        approve.style.gap = "4px";
      } else {
        approve.addEventListener("click", () => approveTrip(t));
      }
      const mapLink = el("a", "icon-mini");
      mapLink.href = "strategic-analytics.html?trip=" + encodeURIComponent(t.id);
      mapLink.title = "View " + t.id + " on the map";
      mapLink.setAttribute("aria-label", "View " + t.id + " on the map");
      mapLink.innerHTML = ICON("map", 15);
      actions.append(approve, iconBtn("edit", "Edit trip " + t.id, "", () => editTrip(t)), mapLink);

      tr.append(
        td(t.id, "strong"),
        td(t.driver),
        td(vehicle),
        td(t.from + " \u2192 " + t.to),
        td(String(t.full)),
        emptiesCell,
        td((t.timeIn || "--") + " | " + (t.timeOut || "--")),
        td(badge(st.label, st.badge), "ta-center"),
        td(actions, "ta-center")
      );
      body.appendChild(tr);
    });
  }

  async function refreshTrips() {
    try {
      trips = await Data.trips.list();
      renderTrips();
    } catch (err) {
      fail(err, "load the trips");
    }
  }

  async function approveTrip(t) {
    if (t.empties == null) {
      Portal.toast("Enter the empties returned first (use the edit button), then approve.");
      editTrip(t);
      return;
    }
    let detail = t.from + " \u2192 " + t.to + " \u00B7 " + Fleet.vehicleLabel(t) + " " + t.plate + " \u00B7 " + t.full + " full goods \u00B7 " + t.empties + " empties returned";
    if (t.empties < t.full) detail += " (" + (t.full - t.empties) + " not yet returned)";
    const note = t.status !== "closed" ? " This trip is still marked " + TRIP_STATUS[t.status].label + "." : "";
    const yes = await Portal.confirm({
      title: "Approve trip " + t.id + "?",
      body: "Approving confirms the trip accountability and shows the empty-tank pickup on the map." + note,
      detail: detail,
      confirmText: "Approve",
    });
    if (!yes) return;
    try {
      t.approved = true;
      await Data.trips.save(t);
      Data.log("Approved trip " + t.id + " \u2014 " + t.from + " \u2192 " + t.to + " (" + t.empties + " empties)", "approved");
      renderTrips();
      Portal.toast("Trip " + t.id + " approved. Empty-tank pickup is now on the map.");
    } catch (err) {
      t.approved = false;
      renderTrips();
      fail(err, "approve the trip");
    }
  }

  function tripFields() {
    return [
      { key: "driver", label: "Driver", type: "text", placeholder: "e.g. J. Avila", maxlength: 40 },
      { key: "type", label: "Vehicle type", type: "select", options: Fleet.VEHICLE_TYPES },
      { key: "make", label: "Vehicle brand / model", type: "text", placeholder: "e.g. Isuzu", maxlength: 40 },
      { key: "plate", label: "Plate number", type: "text", placeholder: "e.g. NX3J79", maxlength: 10 },
      { key: "from", label: "From", type: "select", options: PLACE_NAMES },
      { key: "to", label: "To", type: "select", options: PLACE_NAMES },
      { key: "full", label: "Full goods", type: "number" },
      { key: "empties", label: "Empties returned", type: "number", required: false },
      { key: "timeIn", label: "Time in", type: "time" },
      { key: "timeOut", label: "Time out", type: "time" },
      {
        key: "status",
        label: "Status",
        type: "select",
        options: Object.keys(TRIP_STATUS).map((k) => ({ value: k, label: TRIP_STATUS[k].label })),
      },
    ];
  }

  function validateTrip(v, current) {
    v.plate = v.plate.replace(/[\s-]/g, "").toUpperCase();
    if (!/^[A-Z0-9]{5,8}$/.test(v.plate)) return "Plate number must be 5 to 8 letters/numbers (e.g. NX3J79).";
    if (v.from === v.to) return "From and To must be different places.";
    if (trips.some((x) => x !== current && x.plate === v.plate && x.status !== "closed" && v.status !== "closed")) {
      return "A trip with plate " + v.plate + " is already active.";
    }
    return "";
  }

  function addTrip() {
    openForm({
      title: "Add Trip",
      note: "The trip also appears on the map. Leave Empties returned blank if the trip has not come back yet.",
      fields: tripFields(),
      values: { driver: "", type: "Truck", make: "", plate: "", from: "Daet", to: "Jose Panganiban", full: "", empties: "", timeIn: "", timeOut: "", status: "pending" },
      confirmText: "Add Trip",
      validate: (v) => validateTrip(v, null),
      onSave: async (v) => {
        try {
          const trip = Object.assign({ id: null, approved: false, route: null }, v);
          trip.progress = Fleet.progressForStatus(trip.status, 0);
          const saved = await Data.trips.save(trip);
          trips.unshift(saved);
          Data.log("Added trip " + saved.id + " \u2014 " + saved.from + " \u2192 " + saved.to + " (" + Fleet.vehicleLabel(saved) + ", " + saved.plate + ")");
          renderTrips();
          Portal.toast("Trip " + saved.id + " added and shown on the map.");
        } catch (err) {
          fail(err, "add the trip");
          refreshTrips();
        }
      },
    });
  }

  function editTrip(t) {
    openForm({
      title: "Edit Trip " + t.id,
      fields: tripFields(),
      values: t,
      validate: (v) => validateTrip(v, t),
      onSave: async (v) => {
        try {
          if (v.from !== t.from || v.to !== t.to) t.route = null; // new road route is fetched on the map page
          Object.assign(t, v);
          t.progress = Fleet.progressForStatus(t.status, t.progress);
          await Data.trips.save(t);
          renderTrips();
          Portal.toast("Trip " + t.id + " updated.");
        } catch (err) {
          fail(err, "update the trip");
          refreshTrips();
        }
      },
    });
  }

  /* ---------------- boot ---------------- */
  document.addEventListener("DOMContentLoaded", async () => {
    document.getElementById("addStockBtn").addEventListener("click", addStock);
    document.getElementById("addTankBtn").addEventListener("click", addTank);
    document.getElementById("addTripBtn").addEventListener("click", addTrip);

    await Data.ready; // signed-in + role check (Supabase mode)

    // Only load what this role may use (the database enforces the same rule).
    const can = (f) => !window.Access || Access.can(f);
    const jobs = [refreshInventory()];
    if (can("tank_tracking")) jobs.push(refreshTanks());
    if (can("trip_accountability")) jobs.push(refreshTrips());
    await Promise.all(jobs);

    // Live updates from other devices / tabs.
    Data.inventory.subscribe(refreshInventory);
    if (can("tank_tracking")) Data.tanks.subscribe(refreshTanks);
    if (can("trip_accountability")) Data.trips.subscribe(refreshTrips);
  });
})();
