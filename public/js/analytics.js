// APUYA: DSS - Strategic Analytics & DSS page.
// Data-holder mode: the forecast, cluster and recommendation figures are sample data
// written in the HTML / SERIES below. When the IMS integration is live, replace them
// with the output of the Linear Regression and K-Means jobs.
//
// Shared shell behavior (sidebar, toasts, dialogs, search) is in portal.js.

const SVG_NS = "http://www.w3.org/2000/svg";

/* ------------------------------------------------------------------
   Demand forecasting: average confidence chip
   ------------------------------------------------------------------ */
function initConfidence() {
  const chip = document.getElementById("confChip");
  const cells = document.querySelectorAll("#forecastTable [data-confidence]");
  if (!chip || cells.length === 0) return;

  const values = Array.from(cells).map((c) => Number(c.getAttribute("data-confidence")));
  const avg = values.reduce((sum, v) => sum + v, 0) / values.length;
  chip.textContent = "Confidence: Avg " + Math.round(avg) + "%";
}

/* ------------------------------------------------------------------
   Historical vs forecasted demand chart (plain SVG, no library)
   ------------------------------------------------------------------ */
const X_LABELS = ["May 9", "May 10", "May 11", "May 12", "Today", "May 16", "May 18", "May 20"];
const TODAY_INDEX = 4;

// Observation positions (in x-axis label units) shared by every branch series.
const HIST_X = [0, 0.65, 1, 1.4, 2, 2.4, 3, 3.4, 4];
const FORECAST_X = [4, 5, 6, 7];

function makeSeries(label, hist, forecast) {
  return {
    label: label,
    actual: hist.map((y, i) => [HIST_X[i], y]),
    forecast: forecast.map((y, i) => [FORECAST_X[i], y]),
  };
}

const SERIES = {
  all: makeSeries("All Branches", [20, 37, 29, 35, 51, 40, 56, 63, 74], [74, 72, 68, 62]),
  daet: makeSeries("Daet", [30, 44, 38, 47, 60, 55, 70, 78, 88], [88, 91, 94, 96]),
  "san-lorenzo-ruiz": makeSeries("San Lorenzo Ruiz", [22, 30, 27, 33, 41, 37, 46, 50, 56], [56, 58, 59, 60]),
  pambuhan: makeSeries("Pambuhan", [18, 22, 20, 26, 30, 28, 34, 38, 42], [42, 50, 72, 90]),
  basud: makeSeries("Basud", [40, 42, 39, 43, 41, 44, 42, 43, 44], [44, 44, 43, 43]),
  magang: makeSeries("Magang", [50, 48, 49, 46, 45, 47, 44, 42, 41], [41, 40, 39, 38]),
};

function svgEl(name, attrs, text) {
  const el = document.createElementNS(SVG_NS, name);
  Object.keys(attrs || {}).forEach((k) => el.setAttribute(k, attrs[k]));
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderChart(key) {
  const host = document.getElementById("demandChart");
  const series = SERIES[key] || SERIES.all;
  if (!host) return;

  const W = 620;
  const H = 270;
  const L = 48;
  const R = 596;
  const T = 64;
  const B = 222;
  const xPad = 26;
  const step = (R - L - 2 * xPad) / (X_LABELS.length - 1);
  const X = (i) => L + xPad + i * step;
  const Y = (v) => B - (v / 100) * (B - T);
  const pt = (p) => X(p[0]).toFixed(1) + " " + Y(p[1]).toFixed(1);

  const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, role: "img" });
  const first = series.actual[0][1];
  const today = series.actual[series.actual.length - 1][1];
  const last = series.forecast[series.forecast.length - 1][1];
  svg.setAttribute(
    "aria-label",
    "Historical versus forecasted demand for " + series.label + ". Actual demand goes from " + first +
      " on May 9 to " + today + " today. The forecast reaches " + last + " by May 20."
  );

  // Horizontal grid + y-axis labels
  [0, 20, 40, 60, 80, 100].forEach((v) => {
    svg.appendChild(svgEl("line", { class: "ch-grid", x1: L, x2: R, y1: Y(v), y2: Y(v) }));
    svg.appendChild(svgEl("text", { class: "ch-axis-text", x: L - 10, y: Y(v) + 4, "text-anchor": "end" }, String(v)));
  });

  // x-axis labels
  X_LABELS.forEach((label, i) => {
    svg.appendChild(
      svgEl("text", { class: "ch-axis-text", x: X(i), y: B + 22, "text-anchor": "middle", "font-weight": i === TODAY_INDEX ? 700 : 400 }, label)
    );
  });

  // "Today" divider and zone labels
  svg.appendChild(svgEl("line", { class: "ch-today", x1: X(TODAY_INDEX), x2: X(TODAY_INDEX), y1: 16, y2: B }));
  svg.appendChild(svgEl("text", { class: "ch-zone-text", x: (L + X(TODAY_INDEX)) / 2, y: 40, "text-anchor": "middle" }, "HISTORICAL (Actual)"));
  svg.appendChild(svgEl("text", { class: "ch-zone-text", x: (X(TODAY_INDEX) + R) / 2, y: 40, "text-anchor": "middle" }, "FORECAST (Projected)"));

  // Lines
  svg.appendChild(svgEl("path", { class: "ch-forecast", d: "M" + series.forecast.map(pt).join(" L") }));
  svg.appendChild(svgEl("path", { class: "ch-actual", pathLength: 1, d: "M" + series.actual.map(pt).join(" L") }));

  // Points (with native tooltips)
  const dots = svgEl("g", { class: "ch-dots" });
  series.actual.forEach((p) => {
    const c = svgEl("circle", { class: "ch-dot-actual", cx: X(p[0]), cy: Y(p[1]), r: 3.6 });
    c.appendChild(svgEl("title", {}, "Actual: " + p[1]));
    dots.appendChild(c);
  });
  series.forecast.slice(1).forEach((p) => {
    const c = svgEl("circle", { class: "ch-dot-forecast", cx: X(p[0]), cy: Y(p[1]), r: 3.6 });
    c.appendChild(svgEl("title", {}, "Forecast: " + p[1]));
    dots.appendChild(c);
  });
  svg.appendChild(dots);

  // Legend (bottom right, inside the plot)
  const lx = R - 96;
  const ly = B - 34;
  svg.appendChild(svgEl("line", { x1: lx, x2: lx + 26, y1: ly, y2: ly, stroke: "#0a5a54", "stroke-width": 2.5, "stroke-linecap": "round" }));
  svg.appendChild(svgEl("text", { class: "ch-axis-text", x: lx + 34, y: ly + 4 }, "Actual"));
  svg.appendChild(svgEl("line", { x1: lx, x2: lx + 26, y1: ly + 18, y2: ly + 18, stroke: "#1f9d92", "stroke-width": 2.5, "stroke-dasharray": "6 5", "stroke-linecap": "round" }));
  svg.appendChild(svgEl("text", { class: "ch-axis-text", x: lx + 34, y: ly + 22 }, "Forecast"));

  host.replaceChildren(svg);
}

function initChart() {
  const select = document.getElementById("branchSelect");
  renderChart("all");
  if (select) select.addEventListener("change", () => renderChart(select.value));
}

/* ------------------------------------------------------------------
   Delivery clustering: table <-> schematic map <-> CL buttons
   ------------------------------------------------------------------ */
// Schematic positions only (not GPS). Cluster data itself is read from the table.
const CLUSTER_POS = {
  "CL-1": { x: 150, y: 62 },
  "CL-2": { x: 350, y: 95 },
  "CL-3": { x: 230, y: 140 },
  "CL-4": { x: 150, y: 212 },
};

// Approximate real-world positions (Camarines Norte) for the OpenStreetMap view.
// Sample placement until real branch GPS coordinates come from the IMS.
const CLUSTER_GEO = {
  "CL-1": [14.29, 122.75], // North CN
  "CL-2": [14.11, 123.01], // East CN
  "CL-3": [14.13, 122.9], // Central CN
  "CL-4": [14.03, 122.97], // South CN
};

// Starting view = https://www.openstreetmap.org/#map=6/11.14/122.06
const OSM_HOME = { lat: 11.14, lng: 122.06, zoom: 6 };

const PRIORITY_COLORS = {
  red: { fill: "#fee4e5", stroke: "#e30404", dot: "#c4161c" },
  orange: { fill: "#fef5e4", stroke: "#e28003", dot: "#a35f00" },
  green: { fill: "#dfffe8", stroke: "#05d77f", dot: "#0b7a48" },
};

function readClusters() {
  return Array.from(document.querySelectorAll("#clusterTable tbody tr[data-cluster]")).map((row) => {
    const cells = row.querySelectorAll("td");
    const badge = cells[3].querySelector(".badge");
    const tone = (badge.className.match(/badge-(red|orange|green)/) || [])[1] || "green";
    return {
      id: row.getAttribute("data-cluster"),
      group: cells[1].textContent.trim(),
      branches: Number(cells[2].textContent.trim()),
      priority: badge.textContent.trim(),
      tone: tone,
      efficiency: cells[4].textContent.trim(),
      row: row,
    };
  });
}

function initClusters() {
  const host = document.getElementById("clusterMap");
  const caption = document.getElementById("clusterCaption");
  const buttons = Array.from(document.querySelectorAll(".cl-btn"));
  const clusters = readClusters();
  if (!host || clusters.length === 0) return;

  let selected = null;
  const bubbles = {};

  if (window.L) {
    /* ---------- Real map: OpenStreetMap tiles via Leaflet ---------- */
    const mapEl = document.createElement("div");
    mapEl.className = "osm-map";
    host.replaceChildren(mapEl);

    const map = L.map(mapEl, { scrollWheelZoom: false }).setView([OSM_HOME.lat, OSM_HOME.lng], OSM_HOME.zoom);
    // OpenStreetMap's own tile server blocks requests that carry no Referer,
    // which is what happens when the page is opened as a file (file:///...).
    // On http(s)/localhost we use OSM directly. When opened as a file, or if
    // OSM refuses the tiles, we fall back to Esri's free street map.
    const OSM_ATTR =
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
    const osmLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      referrerPolicy: "strict-origin-when-cross-origin",
      attribution: OSM_ATTR,
    });
    const fallbackLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 19,
        attribution: "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ, OpenStreetMap contributors",
      }
    );

    let baseLayer = window.location.protocol === "file:" ? fallbackLayer : osmLayer;
    baseLayer.addTo(map);
    let tileErrors = 0;
    osmLayer.on("tileerror", () => {
      tileErrors += 1;
      if (tileErrors >= 3 && baseLayer === osmLayer) {
        map.removeLayer(osmLayer);
        baseLayer = fallbackLayer;
        fallbackLayer.addTo(map);
      }
    });

    // Plain "Leaflet" credit (no flag icon).
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');

    // Keep normal page scrolling; wheel-zoom only after the map is clicked.
    map.on("click focus", () => map.scrollWheelZoom.enable());
    map.on("mouseout blur", () => map.scrollWheelZoom.disable());

    const points = [];
    clusters.forEach((c) => {
      const geo = CLUSTER_GEO[c.id];
      if (!geo) return;
      const colors = PRIORITY_COLORS[c.tone];
      points.push(geo);

      const marker = L.circleMarker(geo, {
        radius: 9 + 3 * c.branches,
        color: colors.stroke,
        weight: 2,
        fillColor: colors.dot,
        fillOpacity: 0.45,
      }).addTo(map);
      marker.bindTooltip(c.id + " \u00B7 " + c.group + " (" + c.branches + " branches, " + c.priority + ")", {
        direction: "top",
        offset: [0, -6],
      });
      marker.on("click", () => select(c.id));

      bubbles[c.id] = {
        geo: geo,
        setState: (on, dim) => {
          marker.setStyle({ weight: on ? 4 : 2, fillOpacity: on ? 0.7 : dim ? 0.12 : 0.45, opacity: dim ? 0.4 : 1 });
          if (on) marker.bringToFront();
        },
      };
    });

    const bar = document.createElement("div");
    bar.className = "map-actions";
    bar.innerHTML =
      '<button type="button" class="map-action" data-act="all">Show all clusters</button>' +
      '<button type="button" class="map-action" data-act="home">Reset view</button>';
    host.appendChild(bar);
    bar.querySelector('[data-act="all"]').addEventListener("click", () => {
      if (points.length) map.flyToBounds(points, { padding: [40, 40], maxZoom: 11 });
    });
    bar.querySelector('[data-act="home"]').addEventListener("click", () => {
      map.flyTo([OSM_HOME.lat, OSM_HOME.lng], OSM_HOME.zoom);
    });

    bubbles.__map = map;
    window.apuyaMap = map; // used by js/deliveries.js (rider pointers)
    window.setTimeout(() => map.invalidateSize(), 200);
  } else {
    /* ---------- Offline fallback: schematic SVG ---------- */
    host.innerHTML = '<p class="map-note">Map could not load (no internet connection).</p>';
  }

  function select(id) {
    selected = selected === id ? null : id;

    clusters.forEach((c) => {
      const on = selected === c.id;
      c.row.classList.toggle("is-selected", on);
      if (bubbles[c.id]) bubbles[c.id].setState(on, selected !== null && !on);
    });

    const map = bubbles.__map;
    if (map) {
      const target = selected && bubbles[selected];
      if (target) map.flyTo(target.geo, 11);
      else map.flyTo([OSM_HOME.lat, OSM_HOME.lng], OSM_HOME.zoom);
    }
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-cluster") === selected)));

    const sel = clusters.find((c) => c.id === selected);
    caption.textContent = sel
      ? sel.id + " (" + sel.group + "): " + sel.branches + " branches, " + sel.priority + " route priority, efficiency score " + sel.efficiency + "."
      : "Select a cluster to highlight it on the map.";
  }

  buttons.forEach((b) => b.addEventListener("click", () => select(b.getAttribute("data-cluster"))));
  clusters.forEach((c) => {
    c.row.addEventListener("click", () => select(c.id));
    c.row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        select(c.id);
      }
    });
  });
}

/* ------------------------------------------------------------------
   AI recommendations: owner approval flow
   ------------------------------------------------------------------ */
const REC_STORAGE_KEY = "apuya.dss.recommendations.v1";

function loadRecState() {
  try {
    return JSON.parse(window.sessionStorage.getItem(REC_STORAGE_KEY)) || {};
  } catch (err) {
    return {};
  }
}

function saveRecState(state) {
  try {
    window.sessionStorage.setItem(REC_STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    /* storage unavailable: approvals just won't survive a reload */
  }
}

const CHECK_ICON =
  '<svg class="icon" width="14" height="14" aria-hidden="true"><use href="#icon-check"></use></svg>';

function initRecommendations() {
  const cards = Array.from(document.querySelectorAll(".rec-card"));
  const pendingChip = document.getElementById("pendingCount");
  const state = loadRecState();

  function render() {
    let pending = 0;
    cards.forEach((card) => {
      const id = card.getAttribute("data-rec");
      const btn = card.querySelector(".rec-btn");
      const done = state[id] === "done";
      card.classList.toggle("is-done", done);
      btn.disabled = done;
      if (done) {
        btn.innerHTML = CHECK_ICON + "<span>" + card.getAttribute("data-done-label") + "</span>";
      } else {
        btn.textContent = card.getAttribute("data-label");
        pending += 1;
      }
    });
    if (pendingChip) pendingChip.textContent = pending + " Pending Approval";
  }

  cards.forEach((card) => {
    card.querySelector(".rec-btn").addEventListener("click", async () => {
      const id = card.getAttribute("data-rec");
      const isHold = card.getAttribute("data-kind") === "hold";
      const title = card.querySelector(".rec-title").textContent;
      const detail = card.querySelector(".rec-action").textContent;

      const ok = await Portal.confirm({
        title: isHold ? "Confirm hold?" : "Approve recommendation?",
        body: isHold
          ? "No restock will be scheduled for this cycle."
          : "This tells the branch team to go ahead with the suggested action.",
        detail: title + ". " + detail,
        confirmText: isHold ? "Confirm hold" : "Approve",
      });
      if (!ok) return;

      state[id] = "done";
      saveRecState(state);
      render();
      Portal.toast((isHold ? "Hold confirmed: " : "Approved: ") + title);
    });
  });

  render();
}

// Arriving from a dashboard alert (strategic-analytics.html#rec-2): scroll to it and flash it.
function focusRecFromHash() {
  const match = /^#rec-(\d+)$/.exec(window.location.hash);
  if (!match) return;
  const card = document.getElementById("rec-" + match[1]);
  if (!card) return;
  card.scrollIntoView({ block: "center" });
  card.classList.remove("is-flash");
  card.getBoundingClientRect(); // restart the animation
  card.classList.add("is-flash");
  window.setTimeout(() => card.classList.remove("is-flash"), 2100);
}

document.addEventListener("DOMContentLoaded", () => {
  initConfidence();
  initChart();
  initClusters();
  initRecommendations();
  focusRecFromHash();
  window.addEventListener("hashchange", focusRecFromHash);
});
