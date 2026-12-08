// APUYA: DSS - Strategic Analytics & DSS page.
// Demand forecasts and recommendations use the authenticated Apuya DSS IMS mirror through data.js.
// K-Means uses verified branch coordinates stored in the authenticated DSS database.
//
// Shared shell behavior (sidebar, toasts, dialogs, search) is in portal.js.

const SVG_NS = "http://www.w3.org/2000/svg";
/* ------------------------------------------------------------------
   Live IMS demand table and historical/forecast chart
   ------------------------------------------------------------------ */
const TODAY_INDEX = 6;
const demandNumberFormat = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 2 });
const forecastUnitFormat = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 0 });

function svgEl(name, attrs, text) {
  const el = document.createElementNS(SVG_NS, name);
  Object.keys(attrs || {}).forEach((key) => el.setAttribute(key, attrs[key]));
  if (text !== undefined) el.textContent = text;
  return el;
}

function formatDemand(value) {
  return Number.isFinite(Number(value)) ? demandNumberFormat.format(Number(value)) : "—";
}

function formatForecastUnits(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? forecastUnitFormat.format(Math.round(Math.max(0, amount))) : "—";
}

function formatForecastTotal(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? forecastUnitFormat.format(Math.ceil(Math.max(0, amount))) : "—";
}

let analyticsCustomForecastRange = null;
let analyticsFilterState = { branch: "", date: "", search: "" };

function normalizedBranchName(value) {
  if (window.ApuyaImsCatalog && typeof window.ApuyaImsCatalog.branchKey === "function") {
    return window.ApuyaImsCatalog.branchKey(value);
  }
  return String(value || "").trim().toLowerCase();
}

function readCurrentAnalyticsFilters() {
  const branchControl = document.getElementById("apuyaBranch");
  const dateControl = document.getElementById("apuyaDateRange");
  const searchControl = document.getElementById("pageSearch");
  return {
    branch: branchControl ? String(branchControl.value || "").trim() : analyticsFilterState.branch,
    date: dateControl ? String(dateControl.value || "").trim() : analyticsFilterState.date,
    search: searchControl ? String(searchControl.value || "").trim().toLowerCase() : analyticsFilterState.search,
  };
}

function localAnalyticsDateKey(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function addAnalyticsDays(date, count) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  result.setDate(result.getDate() + count);
  return result;
}

function selectedAnalyticsForecastRange() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const control = document.getElementById("dateRange");
  const controlValue = control ? String(control.value || "") : "";
  const activeKey = controlValue || analyticsFilterState.date || "";
  let start = addAnalyticsDays(today, -29);
  let end = today;

  if (activeKey === "today") {
    start = today;
  } else if (activeKey === "week") {
    const day = (today.getDay() + 6) % 7;
    start = addAnalyticsDays(today, -day);
  } else if (activeKey === "7d") {
    start = addAnalyticsDays(today, -6);
  } else if (activeKey === "30d") {
    start = addAnalyticsDays(today, -29);
  } else if (activeKey === "month") {
    start = new Date(today.getFullYear(), today.getMonth(), 1);
  } else if (controlValue === "custom-applied" && analyticsCustomForecastRange) {
    start = analyticsCustomForecastRange.start;
    end = analyticsCustomForecastRange.end;
  }

  return { startDate: localAnalyticsDateKey(start), endDate: localAnalyticsDateKey(end) };
}

function applyForecastFilters(override) {
  const body = document.getElementById("forecastBody");
  if (!body) return;
  const filters = override || readCurrentAnalyticsFilters();
  const branchKey = normalizedBranchName(filters.branch);
  const q = String(filters.search || "").trim().toLowerCase();
  const items = Array.from(body.querySelectorAll("tr[data-filter-item]"));
  let anyVisible = false;
  items.forEach((row) => {
    const branchMatch = !branchKey || row.dataset.branch === branchKey;
    const searchMatch = !q || row.textContent.toLowerCase().includes(q);
    const visible = branchMatch && searchMatch;
    row.hidden = !visible;
    if (visible) anyVisible = true;
  });
  const note = document.getElementById("forecastNoMatch") || document.querySelector("#forecastScroll .empty-note");
  if (note) note.hidden = !items.length || anyVisible || (!q && !branchKey);
}

function setChartState(message, options) {
  const host = document.getElementById("demandChart");
  if (!host) return;
  const settings = options || {};
  const state = document.createElement("div");
  state.className = "chart-state" + (settings.error ? " is-error" : "") + (settings.loading ? " is-loading apuya-chart-loading" : "");
  state.setAttribute("role", settings.error ? "alert" : "status");
  if (settings.loading) {
    const spinner = document.createElement("span");
    spinner.className = "apuya-loading-spinner";
    spinner.setAttribute("aria-hidden", "true");
    state.append(spinner, document.createTextNode(message));
  } else {
    state.textContent = message;
  }
  host.setAttribute("aria-busy", String(Boolean(settings.loading)));
  host.replaceChildren(state);
}

function updateBranchOptions(forecast) {
  const select = document.getElementById("branchSelect");
  if (!select) return;
  const previous = select.value;
  const branches = forecast && forecast.chartSeries && Array.isArray(forecast.chartSeries.branches)
    ? forecast.chartSeries.branches.map((entry) => entry.branch).filter(Boolean)
    : [];
  const fragment = document.createDocumentFragment();
  fragment.appendChild(new Option("All Branches", "all"));
  branches.forEach((branch) => fragment.appendChild(new Option(branch, branch)));
  select.replaceChildren(fragment);
  select.value = branches.some((branch) => branch.toLocaleLowerCase() === String(previous).toLocaleLowerCase()) ? previous : "all";
}

function renderForecastTable(forecast) {
  const body = document.getElementById("forecastBody");
  if (!body) return;
  const rows = forecast && Array.isArray(forecast.rows) ? forecast.rows : [];
  const fragment = document.createDocumentFragment();

  if (!rows.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.className = "muted ta-center";
    td.setAttribute("role", "status");
    const aggregate = forecast && forecast.chartSeries && forecast.chartSeries.all;
    td.textContent = aggregate && aggregate.state === "invalid"
      ? aggregate.reason || "IMS inventory contains invalid dates or sold quantities. Check the source records and sync again."
      : "No dated IMS sold quantities are available in the forecast window.";
    tr.appendChild(td);
    fragment.appendChild(tr);
  }

  rows.forEach((row) => {
    const tr = document.createElement("tr");
    tr.dataset.filterItem = "";
    tr.dataset.branch = normalizedBranchName(row.branch);
    const values = [
      row.product || "—",
      row.branch || "—",
      row.currentStock === null || row.currentStock === undefined ? "—" : formatDemand(row.currentStock) + " units",
      row.forecastDemand7 === null || row.forecastDemand7 === undefined ? "—" : formatForecastTotal(row.forecastDemand7) + " units",
      row.depletionDate || "—",
      Number.isFinite(Number(row.observedDays)) ? Number(row.observedDays) + " / " + Number(forecast.historyDays || 30) + " days" : "—",
    ];
    values.forEach((value, index) => {
      const td = document.createElement("td");
      td.textContent = value;
      if (index === 2 && row.latestDate) {
        td.title = "Latest stock snapshot in the selected period, dated " + row.latestDate + ".";
      }
      if (index === 3 && row.status && row.status.tone) td.className = "tone-" + row.status.tone;
      if (index === 4 && row.status && row.status.tone) td.className = "tone-" + row.status.tone;
      tr.appendChild(td);
    });
    const statusCell = document.createElement("td");
    const badge = document.createElement("span");
    const tone = row.status && row.status.tone === "red" ? "red" : row.status && row.status.tone === "green" ? "green" : "orange";
    badge.className = "badge badge-" + tone;
    badge.textContent = row.status && row.status.label ? row.status.label : "Collecting data";
    statusCell.appendChild(badge);
    tr.appendChild(statusCell);
    fragment.appendChild(tr);
  });

  body.replaceChildren(fragment);
  if (window.Portal && typeof window.Portal.finishTableLoad === "function") window.Portal.finishTableLoad(body);
  applyForecastFilters();
}

function chartSeriesForBranch(forecast, branch) {
  const chartSeries = forecast && forecast.chartSeries;
  if (!chartSeries) return null;
  if (!branch || branch === "all") return chartSeries.all || null;
  const match = (chartSeries.branches || []).find((entry) => entry.branch.toLocaleLowerCase() === branch.toLocaleLowerCase());
  return match ? match.forecast : null;
}

function renderChart(branch, forecast) {
  const host = document.getElementById("demandChart");
  if (!host) return;
  const selected = branch || "all";
  const series = chartSeriesForBranch(forecast, selected);
  if (!series) {
    setChartState("No IMS sold-quantity history is available for this branch.");
    return;
  }
  if (series.state === "invalid") {
    setChartState(series.reason || "IMS sold-quantity entries contain invalid dates or values. Check the source records and sync again.", { error: true });
    return;
  }
  if (series.state !== "ready") {
    setChartState(series.reason || "At least three distinct dated sold-quantity days are needed to show a forecast.");
    return;
  }

  const dateKeys = forecast.chartDateKeys || [];
  const labels = forecast.chartLabels || [];
  if (dateKeys.length !== 14 || labels.length !== 14 || !Array.isArray(series.predictedDays) || series.predictedDays.length !== 7) {
    setChartState("The live forecast response is incomplete. Retry the IMS refresh.", { error: true });
    return;
  }
  const indexByDate = new Map(dateKeys.map((date, index) => [date, index]));
  const actual = (series.observations || [])
    .filter((point) => indexByDate.has(point.date) && indexByDate.get(point.date) <= TODAY_INDEX)
    .map((point) => [indexByDate.get(point.date), Number(point.value)])
    .filter((point) => Number.isFinite(point[1]));
  const rangeEndObservation = actual.find((point) => point[0] === TODAY_INDEX);
  const latestDatedActualBeforeEnd = actual
    .filter((point) => point[0] < TODAY_INDEX)
    .reduce((latest, point) => !latest || point[0] > latest[0] ? point : latest, null);
  const rangeEndValue = rangeEndObservation ? rangeEndObservation[1] : Number(series.predictedToday);
  const dailyTrend = Number(series.trend);
  const estimatedBridge = [];
  if (latestDatedActualBeforeEnd && Number.isFinite(rangeEndValue) && Number.isFinite(dailyTrend)) {
    for (let index = latestDatedActualBeforeEnd[0] + 1; index <= TODAY_INDEX; index += 1) {
      if (actual.some((point) => point[0] === index)) continue;
      const value = Math.max(0, rangeEndValue + dailyTrend * (index - TODAY_INDEX));
      estimatedBridge.push([index, value]);
    }
  }
  const projected = [[TODAY_INDEX, rangeEndObservation ? rangeEndObservation[1] : Number(series.predictedToday)]]
    .concat(series.predictedDays.map((point) => [indexByDate.get(point.date), Number(point.value)]))
    .filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]));
  if (projected.length < 2) {
    setChartState("There are not enough valid future IMS dates to draw this forecast.");
    return;
  }

  const W = 1000;
  const H = 340;
  const L = 56;
  const R = 980;
  const T = 76;
  const B = 278;
  const xPad = 28;
  const X = (index) => L + xPad + index * ((R - L - 2 * xPad) / (labels.length - 1));
  const values = actual.concat(estimatedBridge, projected).map((point) => Math.max(0, point[1]));
  const observedMax = Math.max(0, ...values);
  const rawStep = Math.max(1, observedMax * 1.1 / 5);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalizedStep = rawStep / magnitude;
  const stepSize = (normalizedStep <= 1 ? 1 : normalizedStep <= 2 ? 2 : normalizedStep <= 5 ? 5 : 10) * magnitude;
  const yMax = Math.max(stepSize, Math.ceil((observedMax * 1.1 || stepSize) / stepSize) * stepSize);
  const Y = (value) => B - (Math.max(0, value) / yMax) * (B - T);
  const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, role: "group" });
  const branchLabel = selected === "all" ? "All Branches" : selected;
  const latestActual = actual.length ? actual[actual.length - 1] : null;
  const rangeEndLabel = labels[TODAY_INDEX] || "the selected period end";
  svg.setAttribute("aria-label", "Historical versus forecasted demand for " + branchLabel + ". " +
    (latestActual ? "Latest recorded actual in this chart is " + formatDemand(latestActual[1]) + " units on " + labels[latestActual[0]] + ". " : "No recorded actual appears in the seven days ending " + rangeEndLabel + ". ") +
    (estimatedBridge.length ? "The dashed bridge includes " + estimatedBridge.length + " model-estimated missing date" + (estimatedBridge.length === 1 ? "" : "s") + "; these are not recorded IMS quantities. " : "") +
    "The seven-day projection starts after " + rangeEndLabel + " and is based on " + series.historyDays + " distinct dated days with recorded sold quantities in the selected date range.");

  const tickCount = Math.round(yMax / stepSize);
  for (let index = 0; index <= tickCount; index += 1) {
    const value = index * stepSize;
    svg.appendChild(svgEl("line", { class: "ch-grid", x1: L, x2: R, y1: Y(value), y2: Y(value) }));
    svg.appendChild(svgEl("text", { class: "ch-axis-text", x: L - 10, y: Y(value) + 4, "text-anchor": "end" }, formatDemand(value)));
  }

  labels.forEach((label, index) => {
    svg.appendChild(svgEl("text", {
      class: "ch-axis-text", x: X(index), y: B + 22, "text-anchor": "middle", "font-weight": index === TODAY_INDEX ? 700 : 400,
    }, label));
  });
  svg.appendChild(svgEl("line", { class: "ch-today", x1: X(TODAY_INDEX), x2: X(TODAY_INDEX), y1: 10, y2: B }));
  svg.appendChild(svgEl("text", { class: "ch-zone-text", x: (L + X(TODAY_INDEX)) / 2, y: 24, "text-anchor": "middle" }, "HISTORICAL (Actual)"));
  svg.appendChild(svgEl("text", { class: "ch-zone-text", x: (X(TODAY_INDEX) + R) / 2, y: 24, "text-anchor": "middle" }, "FORECAST (Projected)"));

  const pathForPoints = (points, splitGaps) => {
    let path = "";
    points.forEach((point, index) => {
      const start = index === 0 || (splitGaps && point[0] - points[index - 1][0] > 1);
      path += (start ? "M" : " L") + X(point[0]).toFixed(1) + " " + Y(point[1]).toFixed(1);
    });
    return path;
  };
  const trailingProjected = estimatedBridge.length && estimatedBridge[estimatedBridge.length - 1][0] === TODAY_INDEX
    ? projected.slice(1)
    : projected;
  const forecastPath = estimatedBridge.length && latestDatedActualBeforeEnd
    ? [latestDatedActualBeforeEnd].concat(estimatedBridge, trailingProjected)
    : projected;
  svg.appendChild(svgEl("path", { class: "ch-forecast", d: pathForPoints(forecastPath, false) }));
  if (actual.length >= 2) {
    const defs = svgEl("defs");
    const grad = svgEl("linearGradient", { id: "chActualAreaGrad", x1: "0", y1: "0", x2: "0", y2: "1" });
    grad.appendChild(svgEl("stop", { offset: "0%", "stop-color": "#0a7c73", "stop-opacity": "0.16" }));
    grad.appendChild(svgEl("stop", { offset: "100%", "stop-color": "#0a7c73", "stop-opacity": "0" }));
    defs.appendChild(grad);
    svg.appendChild(defs);
    let areaD = "";
    let seg = [];
    const flushArea = () => {
      if (seg.length >= 2) {
        areaD += "M" + X(seg[0][0]).toFixed(1) + " " + Y(seg[0][1]).toFixed(1);
        for (let i = 1; i < seg.length; i += 1) {
          areaD += " L" + X(seg[i][0]).toFixed(1) + " " + Y(seg[i][1]).toFixed(1);
        }
        areaD += " L" + X(seg[seg.length - 1][0]).toFixed(1) + " " + B.toFixed(1) +
          " L" + X(seg[0][0]).toFixed(1) + " " + B.toFixed(1) + " Z ";
      }
      seg = [];
    };
    actual.forEach((point, index) => {
      if (index > 0 && point[0] - actual[index - 1][0] > 1) flushArea();
      seg.push(point);
    });
    flushArea();
    if (areaD) svg.appendChild(svgEl("path", { class: "ch-actual-area", d: areaD.trim(), fill: "url(#chActualAreaGrad)", "aria-hidden": "true" }));
  }
  if (actual.length) svg.appendChild(svgEl("path", { class: "ch-actual", pathLength: 1, d: pathForPoints(actual, true) }));

  const futureProjected = projected.slice(1);
  const peakActual = actual.length ? actual.reduce((peak, point) => point[1] > peak[1] ? point : peak) : null;
  const peakForecast = futureProjected.reduce((peak, point) => point[1] > peak[1] ? point : peak);
  const details = document.getElementById("chartPointDetail");
  const defaultDetail = estimatedBridge.length
    ? "Dashed bridge points estimate missing dates through the selected period end from the live trend; they are not recorded sold quantities."
    : "";
  if (details) details.textContent = defaultDetail;
  const peakEntries = (peakActual ? [{ point: peakActual, type: "actual" }] : []).concat([{ point: peakForecast, type: "forecast" }]);
  const peakGap = 16;
  const peakCallouts = peakEntries.map(({ point, type }) => {
    const labelWidth = 166;
    const labelHeight = 42;
    const pointX = X(point[0]);
    const pointY = Y(point[1]);
    const labelX = Math.max(L + 4, Math.min(R - labelWidth - 4, pointX - labelWidth / 2));
    const above = pointY >= 36 + labelHeight + peakGap;
    const labelY = above
      ? Math.max(34, pointY - labelHeight - peakGap)
      : Math.min(B - labelHeight - 10, pointY + peakGap);
    return { point, type, pointX, pointY, labelX, labelY, labelWidth, labelHeight, above };
  });
  if (peakCallouts.length === 2) {
    const [leftCard, rightCard] = peakCallouts[0].pointX <= peakCallouts[1].pointX
      ? [peakCallouts[0], peakCallouts[1]]
      : [peakCallouts[1], peakCallouts[0]];
    const horizOverlap = leftCard.labelX + leftCard.labelWidth + 12 - rightCard.labelX;
    const vertOverlap = Math.abs(leftCard.labelY - rightCard.labelY) < leftCard.labelHeight + 8;
    if (horizOverlap > 0 && vertOverlap) {
      const half = horizOverlap / 2;
      leftCard.labelX = Math.max(L + 4, leftCard.labelX - half);
      rightCard.labelX = Math.min(R - rightCard.labelWidth - 4, rightCard.labelX + half);
      if (leftCard.labelX + leftCard.labelWidth + 8 > rightCard.labelX) {
        const flipCard = rightCard.type === "forecast" ? rightCard : leftCard;
        flipCard.above = !flipCard.above;
        flipCard.labelY = flipCard.above
          ? Math.max(34, flipCard.pointY - flipCard.labelHeight - peakGap)
          : Math.min(B - flipCard.labelHeight - 10, flipCard.pointY + peakGap);
      }
    }
  }
  const connectors = svgEl("g", { class: "ch-peak-connectors", "aria-hidden": "true" });
  peakCallouts.forEach(({ type, pointX, pointY, labelX, labelY, labelWidth, labelHeight, above }) => {
    const stemX = Math.max(labelX + 14, Math.min(labelX + labelWidth - 14, pointX));
    const startY = above ? labelY + labelHeight : labelY;
    const tipY = above ? pointY - 10 : pointY + 10;
    const endY = above ? tipY - 5 : tipY + 5;
    connectors.appendChild(svgEl("path", {
      class: "ch-peak-connector ch-peak-connector-" + type,
      d: "M" + stemX.toFixed(1) + " " + startY.toFixed(1) + " L" + pointX.toFixed(1) + " " + endY.toFixed(1),
    }));
    connectors.appendChild(svgEl("polygon", {
      class: "ch-peak-arrow ch-peak-arrow-" + type,
      points: [
        pointX.toFixed(1) + "," + tipY.toFixed(1),
        (pointX - 4).toFixed(1) + "," + endY.toFixed(1),
        (pointX + 4).toFixed(1) + "," + endY.toFixed(1),
      ].join(" "),
    }));
  });
  svg.appendChild(connectors);

  const dots = svgEl("g", { class: "ch-dots" });
  peakCallouts.forEach(({ type, point }) => dots.appendChild(svgEl("circle", {
    class: "ch-peak-halo ch-peak-halo-" + type, cx: X(point[0]), cy: Y(point[1]), r: 10, "aria-hidden": "true",
  })));
  const allPoints = actual.map((point) => ({ point, type: "actual" }))
    .concat(estimatedBridge.map((point) => ({ point, type: "estimate" })), futureProjected.map((point) => ({ point, type: "forecast" })));
  allPoints.forEach(({ point, type }) => {
    const isPeak = (type === "actual" && peakActual === point) || (type === "forecast" && peakForecast === point);
    const name = type === "actual" ? "Actual" : type === "estimate" ? "Estimated" : "Forecast";
    const styleType = type === "estimate" ? "forecast" : type;
    const pointValue = type === "actual" ? formatDemand(point[1]) : formatForecastUnits(point[1]);
    const dateLabel = labels[Math.round(point[0])];
    const estimatedNote = type === "estimate" ? "; model estimate because no dated IMS quantity is available" : "";
    const circle = svgEl("circle", {
      class: "ch-point ch-dot-" + styleType + (isPeak ? " is-peak" : ""),
      cx: X(point[0]), cy: Y(point[1]), r: isPeak ? 6.5 : 5, tabindex: 0, role: "button",
      "aria-label": name + " demand: " + pointValue + " units on " + dateLabel + estimatedNote,
      "aria-pressed": "false",
    });
    const hideTip = () => svg.querySelectorAll(".ch-hover-tooltip").forEach((tip) => tip.remove());
    const showTip = () => {
      hideTip();
      const width = 176;
      const height = 40;
      const x = X(point[0]);
      const y = Y(point[1]);
      const left = Math.max(8, Math.min(W - width - 8, x - width / 2));
      const top = y > height + 22 ? y - height - 18 : y + 18;
      const tip = svgEl("g", { class: "ch-hover-tooltip ch-hover-tooltip-" + styleType, "aria-hidden": "true", "pointer-events": "none" });
      const tipY = top < y ? top + height + 1 : top - 1;
      const baseY = top < y ? top + height + 7 : top - 7;
      tip.appendChild(svgEl("path", { class: "ch-hover-tooltip-arrow", d: "M" + (x - 5) + " " + baseY + " L" + x + " " + tipY + " L" + (x + 5) + " " + baseY }));
      tip.appendChild(svgEl("rect", { class: "ch-hover-tooltip-card", x: left, y: top, width, height, rx: 8 }));
      tip.appendChild(svgEl("text", { class: "ch-hover-tooltip-title", x: left + 12, y: top + 16 }, name + " demand"));
      tip.appendChild(svgEl("text", { class: "ch-hover-tooltip-value", x: left + 12, y: top + 32 }, pointValue + " units · " + dateLabel));
      svg.appendChild(tip);
      if (details) details.textContent = name + " demand: " + pointValue + " units on " + dateLabel + ".";
    };
    const restoreDetail = () => {
      hideTip();
      if (details) details.textContent = svg.querySelector(".ch-point.is-selected")?.getAttribute("aria-label") || defaultDetail;
    };
    circle.addEventListener("pointerenter", showTip);
    circle.addEventListener("pointerleave", restoreDetail);
    circle.addEventListener("focus", showTip);
    circle.addEventListener("blur", restoreDetail);
    const selectPoint = () => {
      hideTip();
      const wasSelected = circle.classList.contains("is-selected");
      svg.querySelectorAll(".ch-point.is-selected").forEach((item) => {
        item.classList.remove("is-selected");
        item.setAttribute("aria-pressed", "false");
      });
      if (!wasSelected) {
        circle.classList.add("is-selected");
        circle.setAttribute("aria-pressed", "true");
        if (details) details.textContent = circle.getAttribute("aria-label") + ".";
      } else if (details) details.textContent = defaultDetail;
    };
    circle.addEventListener("click", selectPoint);
    circle.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectPoint();
      }
    });
    dots.appendChild(circle);
  });
  svg.appendChild(dots);

  peakCallouts.forEach(({ point, type, labelX, labelY, labelWidth, labelHeight }) => {
    const centerX = (labelX + labelWidth / 2).toFixed(1);
    const label = svgEl("g", { class: "ch-peak-callout ch-peak-callout-" + type, "aria-hidden": "true" });
    label.appendChild(svgEl("rect", { class: "ch-peak-card", x: labelX.toFixed(1), y: labelY.toFixed(1), width: labelWidth, height: labelHeight, rx: 8 }));
    label.appendChild(svgEl("rect", { class: "ch-peak-accent ch-peak-accent-" + type, x: (labelX + 14).toFixed(1), y: (labelY + 1).toFixed(1), width: labelWidth - 28, height: 3, rx: 1.5 }));
    label.appendChild(svgEl("text", { class: "ch-peak-title", x: centerX, y: (labelY + 17).toFixed(1), "text-anchor": "middle" }, (type === "actual" ? "Actual" : "Forecast") + " peak"));
    label.appendChild(svgEl("text", { class: "ch-peak-value", x: centerX, y: (labelY + 33).toFixed(1), "text-anchor": "middle" }, (type === "actual" ? formatDemand(point[1]) : formatForecastUnits(point[1])) + " units · " + labels[Math.round(point[0])]));
    svg.appendChild(label);
  });

  host.setAttribute("aria-busy", "false");
  host.replaceChildren(svg);
  if (window.Portal && typeof window.Portal.reveal === "function") window.Portal.reveal(host);
}

function initLiveDemandForecast() {
  const body = document.getElementById("forecastBody");
  const chart = document.getElementById("demandChart");
  const select = document.getElementById("branchSelect");
  const status = document.getElementById("forecastSyncState");
  const retry = document.getElementById("retryDemandForecast");
  const chip = document.getElementById("confChip");
  const dateRange = document.getElementById("dateRange");
  if (!body || !chart || !select || !status || !retry) return;

  const data = window.Data;
  let latestForecast = null;
  let loadVersion = 0;
  let realtimeStatus = "CONNECTING";
  let lastCheckedDay = new Date().toDateString();
  let forecastStateMessage = "";
  let connectionMessage = "";
  let syncErrorMessage = "";
  let latestForecastRangeKey = "";
  let stopUpdates = () => {};

  const setStatus = (message, options) => {
    const settings = options || {};
    status.replaceChildren();
    if (message && settings.retry) {
      status.appendChild(document.createTextNode(message + " "));
      retry.hidden = false;
    } else {
      status.textContent = message || "";
      retry.hidden = true;
    }
    status.hidden = !message;
    status.classList.toggle("is-error", Boolean(settings.error));
    status.setAttribute("role", settings.error ? "alert" : "status");
  };

  const renderStatus = () => {
    if (syncErrorMessage) {
      const staleNote = latestForecast ? " Showing the last successful snapshot; data may be out of date." : "";
      setStatus(syncErrorMessage + staleNote, { error: true, retry: true });
      return;
    }
    setStatus([forecastStateMessage, connectionMessage].filter(Boolean).join(" "));
  };

  const setLoading = () => {
    if (window.Portal && typeof window.Portal.beginTableLoad === "function") {
      window.Portal.beginTableLoad(body, 7, "Loading live IMS forecast…", { rows: 6 });
    } else {
      body.innerHTML = '<tr><td class="muted ta-center" colspan="7" role="status">Loading live IMS forecast&hellip;</td></tr>';
    }
    chart.setAttribute("aria-busy", "true");
    setChartState("Loading dated IMS sold-quantity history…", { loading: true });
    syncErrorMessage = "";
    forecastStateMessage = "";
    renderStatus();
    if (chip) chip.textContent = "Loading IMS";
  };

  const render = (forecast) => {
    latestForecast = forecast;
    updateBranchOptions(forecast);
    renderForecastTable(forecast);
    renderChart(select.value, forecast);
    const invalidRows = (forecast.rows || []).filter((row) => row.forecastState === "invalid").length;
    const insufficientRows = (forecast.rows || []).filter((row) => row.forecastState === "insufficient").length;
    const aggregate = forecast.chartSeries && forecast.chartSeries.all;
    if (aggregate && aggregate.state === "invalid") {
      forecastStateMessage = aggregate.reason || "IMS records contain invalid dates or sold quantities. Check the source records and sync again.";
    } else if (!forecast.rows || !forecast.rows.length) {
      forecastStateMessage = "No dated IMS sold-quantity entries are available in the selected date range. Sync inventory entries from IMS to build a forecast.";
    } else if (invalidRows) {
      forecastStateMessage = invalidRows + " product/branch series contain invalid source dates or sold quantities. Check those IMS records and sync again.";
    } else if (insufficientRows) {
      forecastStateMessage = insufficientRows + " product/branch series need at least three distinct dated sold-quantity days before a forecast can be calculated.";
    } else {
      forecastStateMessage = "";
    }
    syncErrorMessage = "";
    renderStatus();
    updateForecastChip(forecast);
  };

  const updateForecastChip = (forecast) => {
    if (!chip) return;
    const checked = new Date(forecast && forecast.updatedAt || Date.now());
    const updatedAt = checked.toLocaleString("en-PH");
    if (realtimeStatus === "SUBSCRIBED") {
      chip.textContent = "IMS · Live";
      chip.title = "Realtime database updates are connected. Last queried from the Apuya DSS IMS mirror: " + updatedAt;
    } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED", "DISCONNECTED"].includes(realtimeStatus)) {
      chip.textContent = "IMS · Polling";
      chip.title = "Realtime is disconnected; the IMS mirror is checked every 30 seconds. Last successful query: " + updatedAt;
    } else {
      chip.textContent = "IMS · Updated " + checked.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
      chip.title = "Realtime status: " + realtimeStatus + ". Last queried from the Apuya DSS IMS mirror: " + updatedAt;
    }
  };

  const reportError = (error) => {
    const message = String(error && error.message || error || "");
    let friendly = "Could not load live demand data from IMS. Check the connection and retry.";
    if (!data || data.mode !== "supabase") friendly = "The Apuya DSS database is not connected. Configure the DSS Supabase connection, then retry.";
    else if (/forecast period of 365 days|valid start and end dates|start date must be on or before|future dates cannot/i.test(message)) friendly = message;
    else if (/session|auth|jwt|token/i.test(message)) friendly = "Your sign-in session may have expired. Sign in again, then retry.";
    else if (/sign-in and access check/i.test(message)) friendly = "The sign-in and access check did not finish. Reload the page or sign in again, then retry.";
    else if (/permission|row-level security|42501|not authorized/i.test(message)) friendly = "Your account cannot read synced IMS inventory. Ask the administrator to check IMS Sync access.";
    else if (/ims_live_records|schema cache|does not exist|column|PGRST/i.test(message)) friendly = "The DSS IMS mirror is unavailable or its schema is incomplete. Check the Apuya DSS database setup.";
    else if (/fetch|network|offline|timeout/i.test(message)) friendly = "Could not reach the Apuya DSS database. Check your connection and retry.";
    syncErrorMessage = friendly;
    if (latestForecast) {
      renderChart(select.value, latestForecast);
    } else {
      renderForecastTable({ rows: [] });
      const row = body.querySelector("td");
      if (row) {
        row.textContent = friendly;
        row.setAttribute("role", "alert");
      }
      setChartState(friendly, { error: true });
    }
    renderStatus();
    if (chip) {
      chip.textContent = "IMS · Unavailable";
      chip.title = friendly;
    }
    retry.disabled = false;
    retry.textContent = "Retry";
  };

  const finishRetry = () => {
    retry.disabled = false;
    retry.textContent = "Retry";
  };

  const load = async () => {
    const version = ++loadVersion;
    const range = selectedAnalyticsForecastRange();
    const rangeKey = range.startDate + ".." + range.endDate;
    if (rangeKey !== latestForecastRangeKey) {
      latestForecast = null;
      latestForecastRangeKey = rangeKey;
      document.dispatchEvent(new CustomEvent("apuya:forecast-range-change", { detail: range }));
    }
    retry.disabled = true;
    retry.textContent = "Retrying…";
    if (!latestForecast) setLoading();
    try {
      if (!data || data.mode !== "supabase") throw new Error("Apuya DSS Supabase is not configured.");
      const forecast = await data.demandForecast.list(range);
      if (version !== loadVersion) return;
      render(forecast);
    } catch (error) {
      if (version === loadVersion) reportError(error);
    } finally {
      if (version === loadVersion) finishRetry();
    }
  };

  select.addEventListener("change", () => {
    if (latestForecast) renderChart(select.value, latestForecast);
  });
  if (dateRange) {
    dateRange.addEventListener("change", () => {
      if (dateRange.value === "custom" || dateRange.value === "custom-applied") return;
      analyticsCustomForecastRange = null;
      analyticsFilterState.date = dateRange.value || "";
      void load();
    });
    document.addEventListener("daterange:change", (event) => {
      const detail = event.detail || {};
      if (!(detail.start instanceof Date) || !(detail.end instanceof Date)) return;
      analyticsCustomForecastRange = { start: detail.start, end: detail.end };
      analyticsFilterState.date = "";
      void load();
    });
  }
  const onSearchInput = () => {
    const searchEl = document.getElementById("pageSearch");
    analyticsFilterState.search = searchEl ? String(searchEl.value || "").trim().toLowerCase() : "";
    applyForecastFilters();
  };
  const searchEl = document.getElementById("pageSearch");
  if (searchEl) searchEl.addEventListener("input", onSearchInput);

  const onFiltersApplied = (event) => {
    const detail = event.detail || {};
    analyticsFilterState = {
      branch: String(detail.branch || "").trim(),
      date: String(detail.date || "").trim(),
      search: String(detail.search || "").trim().toLowerCase(),
    };
    applyForecastFilters(analyticsFilterState);

    if (detail.source === "panel-apply" || detail.source === "panel-reset") {
      if (latestForecast) {
        const targetBranch = analyticsFilterState.branch;
        const matchedOption = targetBranch
          ? Array.from(select.options || []).find((opt) => normalizedBranchName(opt.value) === normalizedBranchName(targetBranch))
          : null;
        select.value = matchedOption ? matchedOption.value : "all";
        renderChart(select.value, latestForecast);
      }
      if (analyticsFilterState.date !== "custom-applied") {
        analyticsCustomForecastRange = null;
      }
      void load();
    }
  };
  document.addEventListener("apuya:filters-applied", onFiltersApplied);

  const onImsRefresh = () => { void load(); };
  window.addEventListener("apuya:ims-refresh", onImsRefresh);

  retry.addEventListener("click", () => { void load(); });
  stopUpdates = data && data.demandForecast && typeof data.demandForecast.subscribe === "function"
    ? data.demandForecast.subscribe((forecast, error) => {
        if (error) reportError(error);
        else if (forecast) {
          loadVersion += 1;
          render(forecast);
          finishRetry();
        }
      }, (state) => {
        realtimeStatus = state;
        if (state === "SUBSCRIBED") {
          connectionMessage = "";
          updateForecastChip(latestForecast);
          renderStatus();
        } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED", "DISCONNECTED"].includes(state)) {
          connectionMessage = "Realtime is reconnecting; the page will check the IMS mirror every 30 seconds in the meantime.";
          updateForecastChip(latestForecast);
          renderStatus();
        }
      })
    : () => {};

  const dayTimer = window.setInterval(() => {
    const day = new Date().toDateString();
    if (day !== lastCheckedDay) {
      lastCheckedDay = day;
      void load();
    }
  }, 60000);
  const onVisibilityChange = () => {
    if (!document.hidden) void load();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", () => {
    stopUpdates();
    window.clearInterval(dayTimer);
    if (searchEl) searchEl.removeEventListener("input", onSearchInput);
    document.removeEventListener("apuya:filters-applied", onFiltersApplied);
    window.removeEventListener("apuya:ims-refresh", onImsRefresh);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  }, { once: true });
  void load();
}

/* ------------------------------------------------------------------
   Delivery map and verified cluster results
   ------------------------------------------------------------------ */
// Keep the map centered on Daet until saved trip routes provide bounds.
const OSM_HOME = { lat: 14.1122, lng: 122.9553, zoom: 10 };

function initClusters() {
  const host = document.getElementById("clusterMap");
  const controlsHost = document.getElementById("clusterMapControls");
  const caption = document.getElementById("clusterCaption");
  const tableBody = document.getElementById("clusterTableBody");
  const details = {
    panel: document.getElementById("clusterDetails"),
    code: document.getElementById("clusterDetailCode"),
    name: document.getElementById("clusterDetailName"),
    message: document.getElementById("clusterDetailMessage"),
    branches: document.getElementById("clusterDetailBranches"),
    distance: document.getElementById("clusterDetailDistance"),
    centroid: document.getElementById("clusterDetailCentroid"),
  };
  if (!host || !tableBody) return;

  const clusterMapCard = document.getElementById("clusterMapCard");
  const fullscreenButton = document.getElementById("clusterMapFullscreen");
  const expandIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" /></svg>';
  const exitIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5" /></svg>';
  let map = null;
  let clusterLayer = null;
  let clusters = [];
  let locations = [];
  let selected = null;
  let refreshPromise = null;
  let refreshPending = false;
  let refreshTimer = 0;
  let pollTimer = 0;
  let unsubscribe = () => {};
  let loadVersion = 0;

  function showDetailsEmpty(title, message) {
    details.panel?.classList.add("is-empty");
    if (details.code) details.code.textContent = "CL";
    if (details.name) details.name.textContent = title;
    if (details.message) details.message.textContent = message;
    if (details.branches) details.branches.textContent = "—";
    if (details.distance) details.distance.textContent = "—";
    if (details.centroid) details.centroid.textContent = "—";
    if (caption) caption.textContent = message;
  }

  function setTableMessage(message, retryable, state) {
    const row = document.createElement("tr");
    row.className = "cluster-empty-row";
    const cell = document.createElement("td");
    cell.className = "muted ta-center";
    cell.colSpan = 5;
    cell.setAttribute("role", "status");
    cell.textContent = message;
    if (retryable) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn-outline";
      retry.textContent = "Retry";
      retry.addEventListener("click", () => { void loadLocations(); });
      cell.append(" ", retry);
    }
    row.appendChild(cell);
    tableBody.replaceChildren(row);
    tableBody.setAttribute("aria-busy", String(state === "loading"));
    showDetailsEmpty(state === "error" ? "Cluster data unavailable" : "No cluster data", message);
  }

  function displayClusters() {
    clusters = window.ApuyaKMeans.cluster(locations, { maxClusters: 5 });
    selected = null;
    const groupColors = ["#007f79", "#e07a16", "#2563eb", "#9333ea", "#dc2626"];
    clusterLayer?.clearLayers();
    const rows = document.createDocumentFragment();
    const allPoints = [];

    clusters.forEach((cluster, index) => {
      const color = groupColors[index % groupColors.length];
      cluster.color = color;
      cluster.members.forEach((point) => {
        const coordinate = [point.lat, point.lng];
        allPoints.push(coordinate);
        if (!window.L || !clusterLayer) return;
        const icon = window.L.divIcon({
          className: "cluster-pin-icon",
          html: '<span class="cluster-pin-dot" data-cluster="' + cluster.id + '" style="background:' + color + '"></span>',
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        });
        const marker = window.L.marker(coordinate, { icon, title: point.branch + " · " + cluster.id }).addTo(clusterLayer);
        marker.bindTooltip(point.branch + " · " + cluster.id, { direction: "top", offset: [0, -10] });
        marker.on("click", () => selectCluster(cluster.id));
      });
      const row = document.createElement("tr");
      row.dataset.cluster = cluster.id;
      row.dataset.filterItem = "";
      row.dataset.branch = cluster.members.map((point) => normalizedBranchName(point.branch)).filter(Boolean).join("|");
      row.tabIndex = 0;
      row.setAttribute("aria-label", cluster.id + ", " + cluster.branches + " branches, average distance " + cluster.avgDistanceKm.toFixed(2) + " kilometers");
      [cluster.id, cluster.group, String(cluster.branches), cluster.avgDistanceKm.toFixed(2) + " km", cluster.centroid.lat.toFixed(5) + ", " + cluster.centroid.lng.toFixed(5)].forEach((value) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.appendChild(cell);
      });
      row.addEventListener("click", () => selectCluster(cluster.id));
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectCluster(cluster.id); }
      });
      rows.appendChild(row);
    });

    if (!clusters.length) {
      setTableMessage("No verified branch coordinates added in DSS yet.", false, "empty");
      renderClusterControls();
      applyClusterFilters();
      if (map && locations.length) map.setView([locations[0].lat, locations[0].lng], OSM_HOME.zoom);
      return;
    }
    tableBody.replaceChildren(rows);
    if (window.Portal && typeof window.Portal.finishTableLoad === "function") window.Portal.finishTableLoad(tableBody);
    tableBody.setAttribute("aria-busy", "false");
    details.panel?.classList.remove("is-empty");
    if (details.name) details.name.textContent = "Choose a cluster";
    if (details.message) details.message.textContent = "Select a table row, map point, or cluster button to inspect the computed group.";
    if (details.branches) details.branches.textContent = "—";
    if (details.distance) details.distance.textContent = "—";
    if (details.centroid) details.centroid.textContent = "—";
    if (caption) caption.textContent = "K-Means groups are computed from " + locations.length + " verified DSS branch coordinates.";
    renderClusterControls();
    if (map && allPoints.length) {
      map.invalidateSize({ pan: false });
      map.fitBounds(allPoints, { padding: [40, 40], maxZoom: 11 });
    }
    applyClusterFilters();
  }

  function applyClusterFilters(override) {
    const filters = override || readCurrentAnalyticsFilters();
    const branchKey = normalizedBranchName(filters.branch);
    const q = String(filters.search || "").trim().toLowerCase();
    const items = Array.from(tableBody.querySelectorAll("tr[data-filter-item]"));
    let anyVisible = false;
    items.forEach((row) => {
      const members = String(row.dataset.branch || "").split("|").filter(Boolean);
      const branchMatch = !branchKey || members.includes(branchKey);
      const searchMatch = !q || row.textContent.toLowerCase().includes(q);
      const visible = branchMatch && searchMatch;
      row.hidden = !visible;
      if (visible) anyVisible = true;
    });
    const note = document.getElementById("clusterNoMatch") || document.querySelector("#clusterScroll .empty-note");
    if (note) note.hidden = !items.length || anyVisible || (!q && !branchKey);
  }

  function renderClusterControls() {
    if (!controlsHost) return;
    controlsHost.replaceChildren();
    const bar = document.createElement("div");
    bar.className = "map-actions";
    const all = document.createElement("button");
    all.type = "button";
    all.className = "map-action";
    all.textContent = "Show all clusters";
    all.disabled = locations.length === 0;
    all.addEventListener("click", () => {
      const points = locations.map((point) => [point.lat, point.lng]);
      if (map && points.length) map.flyToBounds(points, { padding: [40, 40], maxZoom: 11 });
    });
    const vehicles = document.createElement("button");
    vehicles.type = "button";
    vehicles.className = "map-action";
    vehicles.dataset.act = "vehicles";
    vehicles.textContent = "Show vehicles";
    vehicles.disabled = true;
    const home = document.createElement("button");
    home.type = "button";
    home.className = "map-action";
    home.textContent = "Reset view";
    home.addEventListener("click", () => map?.flyTo([OSM_HOME.lat, OSM_HOME.lng], OSM_HOME.zoom));
    bar.append(all, vehicles, home);
    controlsHost.appendChild(bar);

    if (clusters.length) {
      const legend = document.createElement("div");
      legend.className = "cluster-priority-legend";
      legend.setAttribute("aria-label", "K-Means geographic groups");
      const heading = document.createElement("strong");
      heading.className = "map-legend-title";
      heading.textContent = "K-Means groups";
      legend.appendChild(heading);
      clusters.forEach((cluster) => {
        const item = document.createElement("span");
        item.className = "cluster-priority-item";
        const dot = document.createElement("i");
        dot.className = "cluster-priority-dot";
        dot.style.backgroundColor = cluster.color;
        item.append(dot, document.createTextNode(cluster.id));
        legend.appendChild(item);
      });
      controlsHost.appendChild(legend);
    }
    const buttonGroup = document.querySelector(".cl-btns");
    if (buttonGroup) {
      buttonGroup.replaceChildren();
      buttonGroup.hidden = clusters.length === 0;
      clusters.forEach((cluster) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "cl-btn";
        button.dataset.cluster = cluster.id;
        button.textContent = cluster.id;
        button.addEventListener("click", () => selectCluster(cluster.id));
        buttonGroup.appendChild(button);
      });
    }
    document.dispatchEvent(new CustomEvent("apuya:cluster-map-controls-ready"));
  }

  function selectCluster(id) {
    selected = selected === id ? null : id;
    const selectedCluster = clusters.find((cluster) => cluster.id === selected);
    document.querySelectorAll("#clusterTable tbody tr[data-cluster]").forEach((row) => row.classList.toggle("is-selected", row.dataset.cluster === selected));
    document.querySelectorAll(".cl-btn").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.cluster === selected)));
    document.querySelectorAll("#clusterMap .cluster-pin-dot[data-cluster]").forEach((dot) => {
      dot.classList.toggle("is-selected", Boolean(selected && dot.dataset.cluster === selected));
      dot.classList.toggle("is-dimmed", Boolean(selected && dot.dataset.cluster !== selected));
    });
    if (selectedCluster && map) map.flyTo([selectedCluster.centroid.lat, selectedCluster.centroid.lng], 11);
    else if (map && locations.length) map.fitBounds(locations.map((point) => [point.lat, point.lng]), { padding: [40, 40], maxZoom: 11 });
    if (!selectedCluster) {
      details.panel?.classList.add("is-empty");
      if (details.code) details.code.textContent = "CL";
      if (details.name) details.name.textContent = "Choose a cluster";
      if (details.message) details.message.textContent = "Select a table row, map point, or cluster button to see its verified branch locations.";
      if (details.branches) details.branches.textContent = "—";
      if (details.distance) details.distance.textContent = "—";
      if (details.centroid) details.centroid.textContent = "—";
      if (caption) caption.textContent = "Select a cluster to highlight it on the map.";
      return;
    }
    details.panel?.classList.remove("is-empty");
    if (details.code) details.code.textContent = selectedCluster.id;
    if (details.name) details.name.textContent = selectedCluster.group;
    if (details.message) details.message.textContent = selectedCluster.members.map((point) => point.branch).join(", ");
    if (details.branches) details.branches.textContent = String(selectedCluster.branches);
    if (details.distance) details.distance.textContent = selectedCluster.avgDistanceKm.toFixed(2) + " km";
    if (details.centroid) details.centroid.textContent = selectedCluster.centroid.lat.toFixed(5) + ", " + selectedCluster.centroid.lng.toFixed(5);
    if (caption) caption.textContent = selectedCluster.id + " has " + selectedCluster.branches + " branches with an average distance of " + selectedCluster.avgDistanceKm.toFixed(2) + " km from its K-Means centroid.";
  }

  function loadMap() {
    if (!window.L || map) return;
    const mapEl = document.createElement("div");
    mapEl.className = "osm-map";
    host.replaceChildren(mapEl);
    map = L.map(mapEl, { scrollWheelZoom: false }).setView([OSM_HOME.lat, OSM_HOME.lng], OSM_HOME.zoom);
    const osmAttr = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
    const osmLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, referrerPolicy: "strict-origin-when-cross-origin", attribution: osmAttr });
    const fallbackLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ, OpenStreetMap contributors" });
    let baseLayer = window.location.protocol === "file:" ? fallbackLayer : osmLayer;
    baseLayer.addTo(map);
    let tileErrors = 0;
    osmLayer.on("tileerror", () => {
      tileErrors += 1;
      if (tileErrors >= 3 && baseLayer === osmLayer) { map.removeLayer(osmLayer); baseLayer = fallbackLayer; fallbackLayer.addTo(map); }
    });
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    map.on("click", () => map.scrollWheelZoom.enable());
    map.on("mouseout", () => map.scrollWheelZoom.disable());
    clusterLayer = L.layerGroup().addTo(map);
    window.apuyaMap = map;
    window.setTimeout(() => map?.invalidateSize(), 200);
  }

  if (clusterMapCard && fullscreenButton) {
    bindAnalyticsFullscreenToggle({
      card: clusterMapCard,
      button: fullscreenButton,
      openLabel: "Open map in full screen",
      exitLabel: "Exit full screen",
      bodyClass: "analytics-fullscreen-open",
      renderContent: (active) => (active ? exitIcon : expandIcon) + "<span>" + (active ? "Exit full screen" : "Full screen") + "</span>",
      onSync: () => window.setTimeout(() => map?.invalidateSize({ pan: false }), 100),
    });
  }

  async function loadLocations() {
    if (refreshPromise) {
      refreshPending = true;
      return refreshPromise;
    }
    const version = ++loadVersion;
    if (window.Portal && typeof window.Portal.beginTableLoad === "function") {
      window.Portal.beginTableLoad(tableBody, 5, "Loading verified branch coordinates from DSS…", { rows: 4 });
    } else {
      setTableMessage("Loading verified branch coordinates from DSS…", false, "loading");
      tableBody.setAttribute("aria-busy", "true");
    }
    refreshPromise = (async () => {
      const data = window.Data;
      if (!data || data.mode !== "supabase" || !data.client) throw new Error("The Apuya DSS database is not configured.");
      await data.ready;
      if (!data.user) throw new Error("Your DSS session expired. Sign in again, then retry.");
      if (window.Access && !window.Access.can("kmeans_clustering")) throw new Error("Your account does not have K-Means access.");
      const result = await data.branchLocations.list();
      if (version !== loadVersion) return;
      locations = result;
      displayClusters();
    })().catch((error) => {
      if (version !== loadVersion) return;
      const message = String(error?.message || "");
      const friendly = /session|jwt|auth/i.test(message)
        ? "Your DSS session expired. Sign in again to load branch coordinates."
        : /42501|row-level security|permission denied|schema cache|dss_branch_locations|does not exist/i.test(message)
          ? "Verified branch location setup is unavailable. Ask the DSS administrator to apply the branch location migration and check your access."
          : /network|failed to fetch|offline/i.test(message)
            ? "Could not reach the DSS database. Check the connection and retry."
            : "Could not load verified branch locations. Check the DSS connection and retry.";
      setTableMessage(friendly, true, "error");
    }).finally(() => {
      refreshPromise = null;
      if (refreshPending) {
        refreshPending = false;
        window.setTimeout(() => { void loadLocations(); }, 0);
      }
    });
    return refreshPromise;
  }

  function startPolling() {
    if (!pollTimer) pollTimer = window.setInterval(() => { if (!document.hidden) void loadLocations(); }, 30000);
  }

  function subscribeLocations() {
    unsubscribe = window.Data.branchLocations.subscribe(() => {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => { void loadLocations(); }, 200);
    }, (status) => {
      if (status === "SUBSCRIBED") { window.clearInterval(pollTimer); pollTimer = 0; void loadLocations(); }
      else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) startPolling();
    });
    startPolling();
  }

  loadMap();
  renderClusterControls();
  void loadLocations().then(() => subscribeLocations()).catch(() => startPolling());
  const onClusterOnline = () => { void loadLocations(); };
  const onClusterVisibility = () => { if (!document.hidden) void loadLocations(); };
  const onClusterImsRefresh = () => { void loadLocations(); };
  const onClusterFilters = (event) => applyClusterFilters(event.detail || null);
  const onClusterSearch = () => applyClusterFilters();
  const clusterSearchEl = document.getElementById("pageSearch");
  window.addEventListener("online", onClusterOnline);
  document.addEventListener("visibilitychange", onClusterVisibility);
  window.addEventListener("apuya:ims-refresh", onClusterImsRefresh);
  document.addEventListener("apuya:filters-applied", onClusterFilters);
  if (clusterSearchEl) clusterSearchEl.addEventListener("input", onClusterSearch);
  window.addEventListener("pagehide", () => {
    unsubscribe();
    window.clearTimeout(refreshTimer);
    window.clearInterval(pollTimer);
    window.removeEventListener("online", onClusterOnline);
    document.removeEventListener("visibilitychange", onClusterVisibility);
    window.removeEventListener("apuya:ims-refresh", onClusterImsRefresh);
    document.removeEventListener("apuya:filters-applied", onClusterFilters);
    if (clusterSearchEl) clusterSearchEl.removeEventListener("input", onClusterSearch);
  }, { once: true });
}/* ------------------------------------------------------------------
   Operational recommendations from live IMS history
   ------------------------------------------------------------------ */
function recommendationSlug(value) {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function buildLiveRecommendations(forecast) {
  const today = localAnalyticsDateKey(new Date());
  if (forecast && forecast.windowEnd && forecast.windowEnd < today) return [];
  const rows = forecast && Array.isArray(forecast.rows) ? forecast.rows : [];
  return rows
    .filter((row) =>
      row &&
      String(row.branch || "").trim() &&
      String(row.product || "").trim() &&
      recommendationSlug(row.branch) &&
      recommendationSlug(row.product) &&
      row.currentStock !== null && row.currentStock !== "" &&
      Number.isFinite(Number(row.currentStock)) &&
      Number(row.currentStock) >= 0 &&
      row.forecastDemand7 !== null && row.forecastDemand7 !== "" &&
      Number.isFinite(Number(row.forecastDemand7)) &&
      Number(row.forecastDemand7) > 0 &&
      Number(row.observedDays) >= 3 &&
      /^\d{4}-\d{2}-\d{2}$/.test(String(row.latestDate || ""))
    )
    .map((row) => {
      const stock = Math.floor(Number(row.currentStock));
      const demand = Math.ceil(Number(row.forecastDemand7));
      const quantity = Math.max(0, demand - stock);
      const type = quantity > 0 ? "restock" : "hold";
      const branch = String(row.branch).trim();
      const product = String(row.product).trim();
      const key = [
        "v1",
        recommendationSlug(branch),
        recommendationSlug(product),
        type,
        row.latestDate,
        stock,
        demand,
        Number(row.observedDays),
      ].join(":");

      return {
        key,
        type,
        branch,
        product,
        stock,
        demand,
        quantity,
        observedDays: Number(row.observedDays),
        latestDate: row.latestDate,
        severity: quantity > 0 && row.status && row.status.label === "Critical" ? "Critical" : quantity > 0 ? "Projected shortfall" : "Stock covers forecast",
        title: (quantity > 0 ? "Restock" : "Hold current stock") + " — " + branch + " (" + product + ")",
        description:
          "Synced IMS stock is " + stock + " units; projected demand for the next 7 days is " + demand +
          " units. The forecast uses " + Number(row.observedDays) + " recorded days.",
        action: quantity > 0
          ? "Recommended: replenish +" + quantity + " units to cover the projected 7-day demand."
          : "Recommended: hold current stock; it covers the projected 7-day demand.",
      };
    })
    .sort((a, b) => Number(b.quantity > 0) - Number(a.quantity > 0) || a.branch.localeCompare(b.branch) || a.product.localeCompare(b.product));
}

function recommendationErrorMessage(error) {
  if (!window.Data || window.Data.mode !== "supabase") {
    return "Apuya DSS is not connected to Supabase. Connect the database before loading recommendations.";
  }

  const message = String(error && error.message || error || "");
  if (/session|auth|jwt|token/i.test(message)) {
    return "Your sign-in session may have expired. Sign in again, then retry.";
  }
  if (/failed to fetch|network|timeout|timed out|offline/i.test(message)) {
    return "Could not reach Supabase. Check the connection and retry.";
  }
  if (/PGRST205|42p01|dss_recommendation_actions/i.test(message)) {
    return "The DSS recommendation-action table is missing. Apply supabase/migrations/20261125120000_dss_recommendation_actions.sql to the Apuya DSS database, then retry.";
  }
  if (/PGRST202|42883|set_dss_recommendation_status/i.test(message)) {
    return "The DSS recommendation decision function is missing. Apply supabase/migrations/20261125120000_dss_recommendation_actions.sql to the Apuya DSS database, then retry.";
  }
  if (/42501|permission denied|row-level security|Decision Recommendations permission/i.test(message)) {
    return "Your account does not have Decision Recommendations access for this branch. Ask a DSS owner to enable that permission, then retry.";
  }
  if (/schema cache/i.test(message)) {
    return "The DSS schema cache is refreshing. Wait a moment, then retry.";
  }
  return "Could not load live recommendations from IMS. Check the database connection and retry.";
}

function initRecommendations() {
  const panel = document.getElementById("recommendationsPanel");
  const stateMessage = document.getElementById("recommendationState");
  const emptyMessage = document.getElementById("recommendationsEmpty");
  const noMatchMessage = document.getElementById("recommendationsNoMatch");
  const retryButton = document.getElementById("retryRecommendations");
  const pendingChip = document.getElementById("pendingCount");
  if (!panel || !stateMessage || !pendingChip) return;

  const data = window.Data;
  let recommendations = [];
  let decisions = new Map();
  let busyKeys = new Set();
  let hasLoaded = false;
  let focusedHash = false;
  let refreshVersion = 0;
  let stopSourceUpdates = () => {};
  let stopDecisionUpdates = () => {};

  function updatePendingCount() {
    const cards = Array.from(panel.querySelectorAll(".rec-card"));
    const visibleKeys = cards.length ? new Set(cards.filter((card) => !card.hidden).map((card) => card.dataset.rec)) : null;
    const pending = recommendations.filter((item) => !decisions.has(item.key) && (!visibleKeys || visibleKeys.has(item.key))).length;
    pendingChip.textContent = pending + " Pending Approval";
  }

  function applyRecommendationFilters(override) {
    if (!hasLoaded || !recommendations.length) {
      noMatchMessage.hidden = true;
      return;
    }
    const filters = override || readCurrentAnalyticsFilters();
    const branchKey = normalizedBranchName(filters.branch);
    const q = String(filters.search || "").trim().toLowerCase();
    const cards = Array.from(panel.querySelectorAll(".rec-card"));
    let anyVisible = false;
    cards.forEach((card) => {
      const branchMatch = !branchKey || card.dataset.branch === branchKey;
      const searchMatch = !q || card.textContent.toLowerCase().includes(q);
      const visible = branchMatch && searchMatch;
      card.hidden = !visible;
      if (visible) anyVisible = true;
    });
    noMatchMessage.hidden = !cards.length || anyVisible || (!q && !branchKey);
    updatePendingCount();
  }

  function setMessage(message, options) {
    const settings = options || {};
    stateMessage.replaceChildren();
    if (message && settings.busy) {
      const loading = document.createElement("span");
      loading.className = "apuya-loading-message";
      const spinner = document.createElement("span");
      spinner.className = "apuya-loading-spinner";
      spinner.setAttribute("aria-hidden", "true");
      loading.append(spinner, document.createTextNode(message));
      stateMessage.appendChild(loading);
    } else {
      stateMessage.textContent = message;
    }
    stateMessage.hidden = !message;
    retryButton.hidden = !settings.retry;
    panel.setAttribute("aria-busy", String(Boolean(settings.busy)));
    if (settings.error) stateMessage.setAttribute("role", "alert");
    else stateMessage.setAttribute("role", "status");
  }

  function renderCards() {
    panel.querySelectorAll(".rec-card").forEach((card) => card.remove());
    noMatchMessage.hidden = true;
    emptyMessage.hidden = recommendations.length > 0 || Boolean(stateMessage.textContent);

    const fragment = document.createDocumentFragment();
    recommendations.forEach((item, index) => {
      const decision = decisions.get(item.key);
      const saving = busyKeys.has(item.key);
      const done = Boolean(decision);
      const card = document.createElement("article");
      card.className = "rec-card" + (done ? " is-done" : "");
      card.id = "rec-" + (index + 1);
      card.dataset.rec = item.key;
      card.dataset.kind = item.type;
      card.dataset.branch = normalizedBranchName(item.branch);
      card.dataset.filterItem = "";

      const tile = document.createElement("span");
      tile.className = "tile " + (item.quantity > 0 ? (item.severity === "Critical" ? "red" : "orange") : "green");
      tile.setAttribute("aria-hidden", "true");
      tile.innerHTML = item.type === "hold"
        ? '<svg class="icon" width="20" height="20"><use href="#icon-check"></use></svg>'
        : '<svg class="icon" width="20" height="20"><use href="#icon-warning"></use></svg>';

      const body = document.createElement("div");
      body.className = "rec-body";
      const title = document.createElement("h3");
      title.className = "rec-title";
      title.textContent = item.title;
      const description = document.createElement("p");
      description.className = "rec-desc";
      description.textContent = item.description;
      const action = document.createElement("p");
      action.className = "rec-action";
      action.textContent = item.action;
      const source = document.createElement("p");
      source.className = "rec-source muted";
      source.textContent = "IMS entry date: " + new Date(item.latestDate + "T12:00:00").toLocaleDateString("en-PH", { year: "numeric", month: "short", day: "numeric" });
      body.append(title, description, action, source);

      const button = document.createElement("button");
      button.className = "btn-outline rec-btn";
      button.type = "button";
      button.dataset.action = "recommendation";
      button.dataset.key = item.key;
      button.setAttribute("aria-label", (item.type === "hold" ? "Mark as on hold for " : "Approve restock for ") + item.branch + " " + item.product);
      button.disabled = done || saving;
      button.setAttribute("aria-busy", String(saving));
      if (saving) button.textContent = "Saving…";
      else if (decision && decision.status === "approved") button.textContent = "Approved";
      else if (decision && decision.status === "on_hold") button.textContent = "On Hold";
      else {
        button.textContent = item.type === "hold" ? "Mark On Hold" : "Approve";
      }

      card.append(tile, body, button);
      fragment.appendChild(card);
    });

    panel.insertBefore(fragment, noMatchMessage);
    emptyMessage.hidden = recommendations.length > 0 || Boolean(stateMessage.textContent);
    if (window.Portal && typeof window.Portal.clearSkeletonCards === "function") window.Portal.clearSkeletonCards(panel);
    panel.setAttribute("aria-busy", "false");

    applyRecommendationFilters();
    if (!focusedHash && recommendations.length) {
      focusRecFromHash();
      focusedHash = true;
    }
  }

  function renderEmpty(forecast) {
    recommendations = [];
    decisions = new Map();
    panel.querySelectorAll(".rec-card").forEach((card) => card.remove());
    noMatchMessage.hidden = true;
    const forecastState = forecast && forecast.chartSeries && forecast.chartSeries.all && forecast.chartSeries.all.state;
    const hasHistory = forecast && Number(forecast.recordsUsed) > 0;
    const isHistoricalRange = forecast && forecast.windowEnd && forecast.windowEnd < localAnalyticsDateKey(new Date());
    emptyMessage.textContent = isHistoricalRange
      ? "Operational recommendations use current IMS stock. Choose a date range ending today before reviewing actions."
      : forecastState === "invalid"
      ? "IMS inventory records contain invalid dates or sold quantities. Correct the source data and sync again before generating recommendations."
      : hasHistory
        ? "No restock or hold recommendation is indicated by the current IMS records. More dated inventory history may be needed."
        : "No synced IMS inventory entries are available yet. Sync inventory data to generate recommendations.";
    emptyMessage.hidden = false;
    pendingChip.textContent = "0 Pending Approval";
    if (window.Portal && typeof window.Portal.clearSkeletonCards === "function") window.Portal.clearSkeletonCards(panel);
    panel.setAttribute("aria-busy", "false");
  }

  function showError(error) {
    const message = recommendationErrorMessage(error);
    pendingChip.textContent = "Unavailable";
    if (window.Portal && typeof window.Portal.clearSkeletonCards === "function") window.Portal.clearSkeletonCards(panel);
    if (!hasLoaded) {
      recommendations = [];
      decisions = new Map();
      panel.querySelectorAll(".rec-card").forEach((card) => card.remove());
    }
    emptyMessage.hidden = true;
    noMatchMessage.hidden = true;
    setMessage(message, { error: true, retry: true, busy: false });
    panel.querySelectorAll(".rec-btn").forEach((button) => { button.disabled = true; });
  }

  async function loadLiveRecommendations() {
    const version = ++refreshVersion;
    retryButton.disabled = true;
    if (!hasLoaded) {
      if (window.Portal && typeof window.Portal.renderSkeletonCards === "function") {
        setMessage("", { busy: true });
        window.Portal.renderSkeletonCards(panel, 3, "Loading recommendations from IMS…");
      } else {
        setMessage("Loading recommendations from IMS…", { busy: true });
      }
    } else {
      panel.setAttribute("aria-busy", "true");
      panel.classList.add("apuya-is-refreshing");
      panel.querySelectorAll(".rec-btn").forEach((button) => { button.disabled = true; });
    }

    try {
      if (!data || data.mode !== "supabase") {
        throw new Error("Supabase is not configured for this page.");
      }
      await data.ready;
      if (!data.user) throw new Error("Your sign-in session has expired.");

      const forecast = await data.demandForecast.list(selectedAnalyticsForecastRange());
      if (version !== refreshVersion) return;
      const candidates = buildLiveRecommendations(forecast);
      if (!candidates.length) {
        hasLoaded = true;
        setMessage("", { busy: false });
        renderEmpty(forecast);
        retryButton.disabled = false;
        return;
      }

      const storedDecisions = await data.recommendations.list(candidates.map((item) => item.key));
      if (version !== refreshVersion) return;
      recommendations = candidates;
      decisions = new Map(storedDecisions.map((entry) => [entry.recommendation_key, entry]));
      hasLoaded = true;
      setMessage("", { busy: false });
      emptyMessage.hidden = true;
      retryButton.hidden = true;
      renderCards();
    } catch (error) {
      if (version === refreshVersion) showError(error);
    } finally {
      if (version === refreshVersion) retryButton.disabled = false;
    }
  }

  async function refreshDecisionStates() {
    if (!hasLoaded || !recommendations.length) return;
    const version = refreshVersion;
    try {
      const storedDecisions = await data.recommendations.list(recommendations.map((item) => item.key));
      if (version !== refreshVersion) return;
      decisions = new Map(storedDecisions.map((entry) => [entry.recommendation_key, entry]));
      setMessage("", { busy: false });
      retryButton.hidden = true;
      renderCards();
    } catch (error) {
      if (version === refreshVersion) showError(error);
    }
  }

  async function handleRecommendationAction(button) {
    const item = recommendations.find((candidate) => candidate.key === button.dataset.key);
    if (!item || busyKeys.has(item.key) || decisions.has(item.key)) return;

    const actionVersion = refreshVersion;
    const nextStatus = item.type === "hold" ? "on_hold" : "approved";
    busyKeys.add(item.key);
    renderCards();
    try {
      const accepted = await Portal.confirm({
        title: item.type === "hold" ? "Confirm hold?" : "Approve restock recommendation?",
        body: "This records your decision in DSS only. It will not change IMS stock or create a purchase order.",
        detail: item.title + ". " + item.action,
        confirmText: item.type === "hold" ? "Confirm hold" : "Approve",
      });
      if (!accepted) return;
      if (actionVersion !== refreshVersion || !recommendations.some((candidate) => candidate.key === item.key)) {
        Portal.toast("This recommendation changed while confirmation was open. Review the latest data and try again.");
        return;
      }

      const result = await data.recommendations.setStatus(item, nextStatus);
      decisions.set(item.key, result);
      Portal.toast(item.type === "hold" ? "Hold recorded in DSS." : "Recommendation approval recorded in DSS.");
      setMessage("", { busy: false });
      renderCards();
    } catch (error) {
      showError(error);
    } finally {
      busyKeys.delete(item.key);
      if (hasLoaded) renderCards();
    }
  }

  panel.addEventListener("click", async (event) => {
    const retry = event.target.closest("#retryRecommendations");
    if (retry) {
      await loadLiveRecommendations();
      return;
    }
    const button = event.target.closest(".rec-btn[data-action='recommendation']");
    if (button) await handleRecommendationAction(button);
  });

  document.addEventListener("apuya:forecast-range-change", () => {
    hasLoaded = false;
    recommendations = [];
    decisions = new Map();
    panel.querySelectorAll(".rec-card").forEach((card) => card.remove());
    void loadLiveRecommendations();
  });

  const onRecFilters = (event) => {
    applyRecommendationFilters(event.detail || null);
  };
  const onRecSearch = () => applyRecommendationFilters();
  const onRecImsRefresh = () => { void loadLiveRecommendations(); };
  const onRecVisibility = () => { if (!document.hidden) void loadLiveRecommendations(); };
  const recSearchInput = document.getElementById("pageSearch");
  document.addEventListener("apuya:filters-applied", onRecFilters);
  if (recSearchInput) recSearchInput.addEventListener("input", onRecSearch);
  window.addEventListener("apuya:ims-refresh", onRecImsRefresh);
  document.addEventListener("visibilitychange", onRecVisibility);

  stopSourceUpdates = data && data.demandForecast && typeof data.demandForecast.subscribe === "function"
    ? data.demandForecast.subscribe((forecast, error) => {
        if (error) showError(error);
        else loadLiveRecommendationsFromForecast(forecast);
      })
    : () => {};
  stopDecisionUpdates = data && data.recommendations && typeof data.recommendations.subscribe === "function"
    ? data.recommendations.subscribe(refreshDecisionStates)
    : () => {};

  async function loadLiveRecommendationsFromForecast(forecast) {
    const version = ++refreshVersion;
    if (hasLoaded) {
      panel.setAttribute("aria-busy", "true");
      panel.querySelectorAll(".rec-btn").forEach((button) => { button.disabled = true; });
    }
    try {
      const candidates = buildLiveRecommendations(forecast);
      if (!candidates.length) {
        hasLoaded = true;
        setMessage("", { busy: false });
        renderEmpty(forecast);
        return;
      }
      const storedDecisions = await data.recommendations.list(candidates.map((item) => item.key));
      if (version !== refreshVersion) return;
      recommendations = candidates;
      decisions = new Map(storedDecisions.map((entry) => [entry.recommendation_key, entry]));
      hasLoaded = true;
      setMessage("", { busy: false });
      emptyMessage.hidden = true;
      retryButton.hidden = true;
      renderCards();
    } catch (error) {
      if (version === refreshVersion) showError(error);
    }
  }

  window.addEventListener("pagehide", () => {
    stopSourceUpdates();
    stopDecisionUpdates();
    document.removeEventListener("apuya:filters-applied", onRecFilters);
    if (recSearchInput) recSearchInput.removeEventListener("input", onRecSearch);
    window.removeEventListener("apuya:ims-refresh", onRecImsRefresh);
    document.removeEventListener("visibilitychange", onRecVisibility);
  }, { once: true });
  loadLiveRecommendations();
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

const ANALYTICS_EXPAND_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" /></svg>';
const ANALYTICS_EXIT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5" /></svg>';

function bindAnalyticsFullscreenToggle(config) {
  const card = config && config.card;
  const button = config && config.button;
  if (!card || !button) return null;

  const openLabel = config.openLabel || "Open in full screen";
  const exitLabel = config.exitLabel || "Exit full screen";
  const bodyClass = config.bodyClass || "analytics-fullscreen-open";
  const renderContent = typeof config.renderContent === "function"
    ? config.renderContent
    : (active) => (active ? ANALYTICS_EXIT_ICON : ANALYTICS_EXPAND_ICON);
  const onSync = typeof config.onSync === "function" ? config.onSync : null;

  const isFullscreen = () => document.fullscreenElement === card || card.classList.contains("is-fullscreen");

  const sync = () => {
    if (document.fullscreenElement === card && card.classList.contains("is-fullscreen")) {
      card.classList.remove("is-fullscreen");
    }
    const active = isFullscreen();
    const label = active ? "Exit full screen" : "View full screen";
    button.innerHTML = renderContent(active);
    button.removeAttribute("title");
    button.dataset.tooltip = label;
    button.setAttribute("aria-label", active ? exitLabel : openLabel);
    button.setAttribute("aria-pressed", String(active));
    if (document.body) {
      const anyFallbackOpen = card.classList.contains("is-fullscreen") ||
        (typeof document.querySelector === "function" && Boolean(document.querySelector(".analytics-fullscreen-card.is-fullscreen, .analytics-fullscreen-section.is-fullscreen, .forecast-card.is-fullscreen")));
      document.body.classList.toggle(bodyClass, bodyClass === "forecast-fullscreen-open" ? card.classList.contains("is-fullscreen") : anyFallbackOpen);
    }
    if (onSync) onSync(active);
  };

  const handleClick = async () => {
    if (document.fullscreenElement === card && typeof document.exitFullscreen === "function") {
      try {
        await document.exitFullscreen();
      } catch (error) {
        console.error("Could not exit full screen:", error);
      } finally {
        card.classList.remove("is-fullscreen");
        sync();
      }
      return;
    }

    if (card.classList.contains("is-fullscreen")) {
      card.classList.remove("is-fullscreen");
      sync();
      return;
    }

    if (document.fullscreenEnabled !== false && typeof card.requestFullscreen === "function") {
      try {
        let timer;
        await Promise.race([
          Promise.resolve(card.requestFullscreen()),
          new Promise((resolve) => { timer = window.setTimeout(resolve, 250); }),
        ]);
        window.clearTimeout(timer);
        if (document.fullscreenElement === card) {
          sync();
          return;
        }
      } catch (error) {
        // Fall back to viewport-fixed full screen when native fullscreen is blocked (e.g. embedded view).
      }
    }

    card.classList.add("is-fullscreen");
    sync();
  };

  const handleKeydown = (event) => {
    if (event.key === "Escape" && card.classList.contains("is-fullscreen")) {
      card.classList.remove("is-fullscreen");
      sync();
    }
  };

  button.addEventListener("click", handleClick);
  document.addEventListener("fullscreenchange", sync);
  document.addEventListener("keydown", handleKeydown);
  window.addEventListener("pagehide", () => {
    document.removeEventListener("fullscreenchange", sync);
    document.removeEventListener("keydown", handleKeydown);
    if (document.body) document.body.classList.remove(bodyClass);
  }, { once: true });

  sync();
  return { sync, handleClick };
}

function initDemandForecastFullscreen() {
  bindAnalyticsFullscreenToggle({
    card: document.getElementById("forecastCard"),
    button: document.getElementById("forecastFullscreenBtn"),
    openLabel: "Open demand forecasting in full screen",
    exitLabel: "Exit demand forecasting full screen",
    bodyClass: "forecast-fullscreen-open",
  });
}

function initAnalyticsFullscreenToggles() {
  [
    {
      cardId: "clusterTableCard",
      buttonId: "clusterTableFullscreenBtn",
      openLabel: "Open cluster table in full screen",
      exitLabel: "Exit cluster table full screen",
    },
    {
      cardId: "deliveryListCard",
      buttonId: "deliveryListFullscreenBtn",
      openLabel: "Open deliveries list in full screen",
      exitLabel: "Exit deliveries list full screen",
    },
    {
      cardId: "recommendationsCard",
      buttonId: "recommendationsFullscreenBtn",
      openLabel: "Open operational recommendations in full screen",
      exitLabel: "Exit operational recommendations full screen",
    },
  ].forEach((entry) => {
    bindAnalyticsFullscreenToggle({
      card: document.getElementById(entry.cardId),
      button: document.getElementById(entry.buttonId),
      openLabel: entry.openLabel,
      exitLabel: entry.exitLabel,
      bodyClass: "analytics-fullscreen-open",
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initDemandForecastFullscreen();
  initAnalyticsFullscreenToggles();
  initLiveDemandForecast();
  initClusters();
  initRecommendations();
  focusRecFromHash();
  window.addEventListener("hashchange", focusRecFromHash);
});
