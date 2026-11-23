// APUYA: DSS - Strategic Analytics & DSS page.
// Demand, cluster and recommendation values are still sample inputs. The IMS bridge
// mirrors inventory-entry sold counts, but this forecast is not wired to that history yet.
// Depletion dates and chart labels are anchored to the user's current local date.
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
const TODAY_INDEX = 4;
const DAY_MS = 24 * 60 * 60 * 1000;
const CHART_DAY_OFFSETS = [-5, -4, -3, -2, 0, 2, 4, 6];

function localDayStart(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function chartDateLabels(now) {
  const today = localDayStart(now);
  return CHART_DAY_OFFSETS.map((offset) => {
    if (offset === 0) return "Today";
    const date = new Date(today);
    date.setDate(date.getDate() + offset);
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  });
}

function quantityFromCell(cell) {
  const match = String(cell && cell.textContent || "").match(/\d[\d,]*(?:\.\d+)?/);
  return match ? Number(match[0].replace(/,/g, "")) : NaN;
}

function updateForecastDepletionDates(now) {
  const today = localDayStart(now);
  document.querySelectorAll("#forecastTable tbody tr").forEach((row) => {
    const stock = quantityFromCell(row.cells[2]);
    const demandPerWeek = quantityFromCell(row.cells[3]);
    const dateCell = row.cells[4];
    if (!dateCell) return;

    if (!Number.isFinite(stock) || stock < 0 || !Number.isFinite(demandPerWeek) || demandPerWeek <= 0) {
      dateCell.textContent = "Unavailable";
      dateCell.removeAttribute("data-estimated-depletion");
      return;
    }

    const depletionTime = new Date(now.getTime() + (stock / (demandPerWeek / 7)) * DAY_MS);
    if (!Number.isFinite(depletionTime.getTime())) {
      dateCell.textContent = "Unavailable";
      dateCell.removeAttribute("data-estimated-depletion");
      return;
    }
    const depletionDay = localDayStart(depletionTime);
    const daysUntil = Math.round((depletionDay.getTime() - today.getTime()) / DAY_MS);
    const dateLabel = depletionDay.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const relativeLabel = daysUntil <= 0 ? "Today" : daysUntil === 1 ? "Tomorrow" : "";

    dateCell.textContent = relativeLabel ? dateLabel + " (" + relativeLabel + ")" : dateLabel;
    dateCell.dataset.estimatedDepletion = [
      depletionDay.getFullYear(),
      String(depletionDay.getMonth() + 1).padStart(2, "0"),
      String(depletionDay.getDate()).padStart(2, "0"),
    ].join("-");
  });
}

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

function renderChart(key, now) {
  const host = document.getElementById("demandChart");
  const series = SERIES[key] || SERIES.all;
  if (!host) return;
  const xLabels = chartDateLabels(now || new Date());

  const W = 1000;
  const H = 340;
  const L = 56;
  const R = 980;
  const T = 58;
  const B = 278;
  const xPad = 28;
  const step = (R - L - 2 * xPad) / (xLabels.length - 1);
  const X = (i) => L + xPad + i * step;
  const Y = (v) => B - (v / 100) * (B - T);
  const pt = (p) => X(p[0]).toFixed(1) + " " + Y(p[1]).toFixed(1);

  const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, role: "group" });
  const first = series.actual[0][1];
  const today = series.actual[series.actual.length - 1][1];
  const last = series.forecast[series.forecast.length - 1][1];
  svg.setAttribute(
    "aria-label",
    "Historical versus forecasted demand for " + series.label + ". Actual demand goes from " + first +
      " on " + xLabels[0] + " to " + today + " today. The forecast reaches " + last + " by " + xLabels[xLabels.length - 1] + "."
  );

  // Horizontal grid + y-axis labels
  [0, 20, 40, 60, 80, 100].forEach((v) => {
    svg.appendChild(svgEl("line", { class: "ch-grid", x1: L, x2: R, y1: Y(v), y2: Y(v) }));
    svg.appendChild(svgEl("text", { class: "ch-axis-text", x: L - 10, y: Y(v) + 4, "text-anchor": "end" }, String(v)));
  });

  // x-axis labels
  xLabels.forEach((label, i) => {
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

  // Points are keyboard-focusable and report their value when selected.
  const dots = svgEl("g", { class: "ch-dots" });
  const detail = document.getElementById("chartPointDetail");
  const peakActual = series.actual.reduce((peak, point) => point[1] > peak[1] ? point : peak);
  const peakForecast = series.forecast.slice(1).reduce((peak, point) => point[1] > peak[1] ? point : peak);
  const peaks = [
    { point: peakActual, type: "actual" },
    { point: peakForecast, type: "forecast" },
  ];
  const peakCallouts = peaks.map(({ point, type }) => {
    const labelWidth = 164;
    const labelHeight = 42;
    const pointX = X(point[0]);
    const pointY = Y(point[1]);
    const labelX = type === "actual"
      ? Math.max(8, pointX - labelWidth - 12)
      : Math.min(W - labelWidth - 8, pointX + 14);
    const labelY = pointY < 104
      ? Math.min(H - labelHeight - 8, pointY + 16)
      : Math.max(50, pointY - labelHeight - 16);
    return { point, type, pointX, pointY, labelX, labelY, labelWidth, labelHeight };
  });
  const connectors = svgEl("g", { class: "ch-peak-connectors", "aria-hidden": "true" });
  peakCallouts.forEach(({ type, pointX, pointY, labelX, labelY, labelWidth, labelHeight }) => {
    const anchorX = type === "actual" ? labelX + labelWidth : labelX;
    const anchorY = pointY < labelY ? labelY : pointY > labelY + labelHeight ? labelY + labelHeight : labelY + labelHeight / 2;
    const dx = pointX - anchorX;
    const dy = pointY - anchorY;
    const length = Math.max(1, Math.hypot(dx, dy));
    const unitX = dx / length;
    const unitY = dy / length;
    const endX = pointX - (dx / length) * 10;
    const endY = pointY - (dy / length) * 10;
    const wing = 4;
    connectors.appendChild(svgEl("path", {
      class: "ch-peak-connector ch-peak-connector-" + type,
      d: "M" + anchorX + " " + anchorY + " L" + endX.toFixed(1) + " " + endY.toFixed(1),
    }));
    connectors.appendChild(svgEl("polygon", {
      class: "ch-peak-arrow ch-peak-arrow-" + type,
      points: [
        pointX + "," + pointY,
        (endX - unitY * wing).toFixed(1) + "," + (endY + unitX * wing).toFixed(1),
        (endX + unitY * wing).toFixed(1) + "," + (endY - unitX * wing).toFixed(1),
      ].join(" "),
    }));
  });
  svg.appendChild(connectors);

  svg.setAttribute(
    "aria-label",
    svg.getAttribute("aria-label") + " Peak actual demand is " + peakActual[1] + " units on " +
      xLabels[Math.round(peakActual[0])] + ". Peak forecast demand after today is " + peakForecast[1] +
      " units on " + xLabels[Math.round(peakForecast[0])] + "."
  );
  if (detail) detail.textContent = "Actual and forecast peaks are highlighted on the chart.";

  peaks.forEach(({ point, type }) => {
    dots.appendChild(svgEl("circle", {
      class: "ch-peak-halo ch-peak-halo-" + type,
      cx: X(point[0]),
      cy: Y(point[1]),
      r: 10,
      "aria-hidden": "true",
    }));
  });

  const addPoint = (p, type, isPeak) => {
    const name = type === "actual" ? "Actual" : "Forecast";
    const c = svgEl("circle", {
      class: "ch-point ch-dot-" + type + (isPeak ? " is-peak" : ""),
      cx: X(p[0]),
      cy: Y(p[1]),
      r: isPeak ? 6.5 : 5,
      tabindex: 0,
      role: "button",
      "aria-label": name + " demand: " + p[1] + " units on " + xLabels[Math.round(p[0])],
      "aria-pressed": "false",
    });
    const showPointTooltip = () => {
      svg.querySelectorAll(".ch-hover-tooltip").forEach((tooltip) => tooltip.remove());
      const tooltipWidth = 172;
      const tooltipHeight = 40;
      const pointX = X(p[0]);
      const pointY = Y(p[1]);
      const tooltipX = Math.max(8, Math.min(W - tooltipWidth - 8, pointX - tooltipWidth / 2));
      const tooltipY = pointY > tooltipHeight + 22 ? pointY - tooltipHeight - 18 : pointY + 18;
      const tip = svgEl("g", { class: "ch-hover-tooltip ch-hover-tooltip-" + type, "aria-hidden": "true", "pointer-events": "none" });
      const arrowTipY = tooltipY < pointY ? tooltipY + tooltipHeight + 1 : tooltipY - 1;
      const arrowBaseY = tooltipY < pointY ? tooltipY + tooltipHeight + 7 : tooltipY - 7;
      tip.appendChild(svgEl("path", {
        class: "ch-hover-tooltip-arrow",
        d: "M" + (pointX - 5) + " " + arrowBaseY + " L" + pointX + " " + arrowTipY + " L" + (pointX + 5) + " " + arrowBaseY,
      }));
      tip.appendChild(svgEl("rect", { class: "ch-hover-tooltip-card", x: tooltipX, y: tooltipY, width: tooltipWidth, height: tooltipHeight, rx: 8 }));
      tip.appendChild(svgEl("text", { class: "ch-hover-tooltip-title", x: tooltipX + 12, y: tooltipY + 16 }, name + " demand"));
      tip.appendChild(svgEl("text", { class: "ch-hover-tooltip-value", x: tooltipX + 12, y: tooltipY + 32 }, p[1] + " units  ·  " + xLabels[Math.round(p[0])]));
      svg.appendChild(tip);
    };
    const hidePointTooltip = () => svg.querySelectorAll(".ch-hover-tooltip").forEach((tooltip) => tooltip.remove());
    const showPointDetail = () => {
      showPointTooltip();
      if (detail) detail.textContent = name + " demand: " + p[1] + " units on " + xLabels[Math.round(p[0])] + ".";
    };
    const restorePointDetail = () => {
      hidePointTooltip();
      if (!detail) return;
      const selected = svg.querySelector(".ch-point.is-selected");
      detail.textContent = selected
        ? selected.getAttribute("aria-label") + "."
        : "Actual and forecast peaks are highlighted on the chart.";
    };
    if (!isPeak) {
      c.addEventListener("pointerenter", showPointDetail);
      c.addEventListener("pointerleave", restorePointDetail);
      c.addEventListener("focus", showPointDetail);
      c.addEventListener("blur", restorePointDetail);
    }
    const selectPoint = () => {
      hidePointTooltip();
      const wasSelected = c.classList.contains("is-selected");
      svg.querySelectorAll(".ch-point.is-selected").forEach((point) => {
        point.classList.remove("is-selected");
        point.setAttribute("aria-pressed", "false");
      });
      if (!wasSelected) {
        c.classList.add("is-selected");
        c.setAttribute("aria-pressed", "true");
        if (detail) detail.textContent = name + " demand: " + p[1] + " units on " + xLabels[Math.round(p[0])] + ".";
      } else if (detail) {
        detail.textContent = "Actual and forecast peaks are highlighted on the chart.";
      }
    };
    c.addEventListener("click", () => {
      selectPoint();
      c.blur();
    });
    c.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectPoint();
      }
    });
    dots.appendChild(c);
  };
  series.actual.forEach((p) => addPoint(p, "actual", p === peakActual));
  series.forecast.slice(1).forEach((p) => addPoint(p, "forecast", p === peakForecast));
  svg.appendChild(dots);

  peakCallouts.forEach(({ point, type, labelX, labelY, labelWidth, labelHeight }) => {
    const label = svgEl("g", { class: "ch-peak-callout ch-peak-callout-" + type, "aria-hidden": "true" });
    label.appendChild(svgEl("rect", { x: labelX, y: labelY, width: labelWidth, height: labelHeight, rx: 8 }));
    label.appendChild(svgEl("text", { class: "ch-peak-title", x: labelX + 11, y: labelY + 15 }, (type === "actual" ? "Actual" : "Forecast") + " peak"));
    label.appendChild(svgEl("text", { class: "ch-peak-value", x: labelX + 11, y: labelY + 32 }, point[1] + " units · " + xLabels[Math.round(point[0])]));
    svg.appendChild(label);
  });

  host.replaceChildren(svg);
}

function initChart() {
  const select = document.getElementById("branchSelect");
  if (select) select.addEventListener("change", () => renderChart(select.value, new Date()));
}

function initCurrentDateRefresh() {
  let lastRenderedDay = "";
  const refresh = () => {
    const now = new Date();
    const dayKey = [now.getFullYear(), now.getMonth(), now.getDate()].join("-");
    if (dayKey === lastRenderedDay) return;
    lastRenderedDay = dayKey;

    updateForecastDepletionDates(now);
    const branch = document.getElementById("branchSelect");
    renderChart(branch ? branch.value : "all", now);
  };

  refresh();
  window.setInterval(refresh, 60 * 1000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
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
  const controlsHost = document.getElementById("clusterMapControls");
  const caption = document.getElementById("clusterCaption");
  const details = {
    panel: document.getElementById("clusterDetails"),
    code: document.getElementById("clusterDetailCode"),
    name: document.getElementById("clusterDetailName"),
    message: document.getElementById("clusterDetailMessage"),
    branches: document.getElementById("clusterDetailBranches"),
    priority: document.getElementById("clusterDetailPriority"),
    efficiency: document.getElementById("clusterDetailEfficiency"),
  };
  const buttons = Array.from(document.querySelectorAll(".cl-btn"));
  const clusters = readClusters();
  if (!host || clusters.length === 0) return;

  const mapCard = document.getElementById("clusterMapCard");
  const fullscreenButton = document.getElementById("clusterMapFullscreen");
  if (mapCard && fullscreenButton) {
    const expandIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" /></svg>';
    const exitIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5" /></svg>';
    const syncFullscreenButton = () => {
      const isFullscreen = document.fullscreenElement === mapCard;
      fullscreenButton.innerHTML = (isFullscreen ? exitIcon : expandIcon) +
        "<span>" + (isFullscreen ? "Exit full screen" : "Full screen") + "</span>";
      fullscreenButton.setAttribute("aria-label", isFullscreen ? "Exit full screen" : "Open map in full screen");
      fullscreenButton.title = isFullscreen ? "Exit full screen" : "Open map in full screen";
      window.setTimeout(() => {
        if (bubbles.__map) bubbles.__map.invalidateSize({ pan: false });
      }, 100);
    };

    fullscreenButton.addEventListener("click", async () => {
      try {
        if (document.fullscreenElement === mapCard) {
          await document.exitFullscreen();
        } else if (mapCard.requestFullscreen) {
          await mapCard.requestFullscreen();
        }
      } catch (error) {
        console.error("Could not toggle map full screen:", error);
      }
    });
    document.addEventListener("fullscreenchange", syncFullscreenButton);
  }

  let selected = null;
  const bubbles = {};
  const points = [];
  const clusterViewOptions = { padding: [40, 40], maxZoom: 11 };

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
      marker.bindTooltip(c.id, {
        permanent: true,
        direction: "top",
        offset: [0, -9],
        className: "cluster-id-tooltip",
        opacity: 1,
      });
      marker.on("click", () => select(c.id));

      bubbles[c.id] = {
        geo: geo,
        setState: (on, dim) => {
          marker.setStyle({ weight: on ? 4 : 2, fillOpacity: on ? 0.7 : dim ? 0.12 : 0.45, opacity: dim ? 0.4 : 1 });
          const label = marker.getTooltip() && marker.getTooltip().getElement();
          if (label) {
            label.classList.toggle("is-selected", on);
            label.classList.toggle("is-dimmed", dim);
          }
          if (on) marker.bringToFront();
        },
      };
    });

    if (points.length) map.fitBounds(points, clusterViewOptions);

    const bar = document.createElement("div");
    bar.className = "map-actions";
    bar.innerHTML =
      '<button type="button" class="map-action" data-act="all">Show all clusters</button>' +
      '<button type="button" class="map-action" data-act="vehicles" disabled>Show vehicles</button>' +
      '<button type="button" class="map-action" data-act="home">Reset view</button>';
    if (controlsHost) controlsHost.appendChild(bar);
    const priorityLegend = document.createElement("div");
    priorityLegend.className = "cluster-priority-legend";
    priorityLegend.setAttribute("aria-label", "Cluster priority legend");
    priorityLegend.innerHTML =
      '<strong class="map-legend-title">Cluster priority</strong>' +
      '<span class="cluster-priority-item"><i class="cluster-priority-dot priority-high"></i>High</span>' +
      '<span class="cluster-priority-item"><i class="cluster-priority-dot priority-medium"></i>Medium</span>' +
      '<span class="cluster-priority-item"><i class="cluster-priority-dot priority-low"></i>Low / Flex</span>';
    if (controlsHost) controlsHost.appendChild(priorityLegend);
    bar.querySelector('[data-act="all"]').addEventListener("click", () => {
      if (points.length) map.flyToBounds(points, clusterViewOptions);
    });
    bar.querySelector('[data-act="home"]').addEventListener("click", () => {
      if (points.length) map.flyToBounds(points, clusterViewOptions);
      else map.flyTo([OSM_HOME.lat, OSM_HOME.lng], OSM_HOME.zoom);
    });

    bubbles.__map = map;
    window.apuyaMap = map; // used by js/deliveries.js (rider pointers)
    window.setTimeout(() => {
      map.invalidateSize();
      if (points.length) map.fitBounds(points, clusterViewOptions);
    }, 200);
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
      else if (points.length) map.flyToBounds(points, clusterViewOptions);
      else map.flyTo([OSM_HOME.lat, OSM_HOME.lng], OSM_HOME.zoom);
    }
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-cluster") === selected)));

    const sel = clusters.find((c) => c.id === selected);
    caption.textContent = sel
      ? sel.id + " (" + sel.group + "): " + sel.branches + " branches, " + sel.priority + " route priority, efficiency score " + sel.efficiency + "."
      : "Select a cluster to highlight it on the map.";
    if (details.panel) {
      details.panel.classList.toggle("is-empty", !sel);
      details.code.textContent = sel ? sel.id : "CL";
      details.name.textContent = sel ? sel.group : "Choose a cluster";
      details.message.textContent = sel
        ? sel.id + " cluster summary"
        : "Select a map marker, table row, or CL button to see its details.";
      details.branches.textContent = sel ? String(sel.branches) : "\u2014";
      details.priority.textContent = sel ? sel.priority : "\u2014";
      details.priority.dataset.tone = sel ? sel.tone : "";
      details.efficiency.textContent = sel ? sel.efficiency : "\u2014";
    }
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
  initCurrentDateRefresh();
  initClusters();
  initRecommendations();
  focusRecFromHash();
  window.addEventListener("hashchange", focusRecFromHash);
});
