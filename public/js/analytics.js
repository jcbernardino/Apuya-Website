// APUYA: DSS - Strategic Analytics & DSS page.
// Demand forecasts and recommendations use the authenticated Apuya DSS IMS mirror through data.js.
// The clustering map remains a schematic; it is not a source of inventory or sold-quantity data.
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
  let start = addAnalyticsDays(today, -29);
  let end = today;

  if (control && control.value === "today") {
    start = today;
  } else if (control && control.value === "7d") {
    start = addAnalyticsDays(today, -6);
  } else if (control && control.value === "30d") {
    start = addAnalyticsDays(today, -29);
  } else if (control && control.value === "month") {
    start = new Date(today.getFullYear(), today.getMonth(), 1);
  } else if (control && control.value === "custom-applied" && analyticsCustomForecastRange) {
    start = analyticsCustomForecastRange.start;
    end = analyticsCustomForecastRange.end;
  }

  return { startDate: localAnalyticsDateKey(start), endDate: localAnalyticsDateKey(end) };
}

function setChartState(message, options) {
  const host = document.getElementById("demandChart");
  if (!host) return;
  const settings = options || {};
  const state = document.createElement("div");
  state.className = "chart-state" + (settings.error ? " is-error" : "") + (settings.loading ? " is-loading" : "");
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
  const search = document.getElementById("pageSearch");
  if (search) search.dispatchEvent(new Event("input", { bubbles: true }));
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
  const T = 58;
  const B = 278;
  const xPad = 28;
  const X = (index) => L + xPad + index * ((R - L - 2 * xPad) / (labels.length - 1));
  const values = actual.concat(projected).map((point) => Math.max(0, point[1]));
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
  svg.appendChild(svgEl("line", { class: "ch-today", x1: X(TODAY_INDEX), x2: X(TODAY_INDEX), y1: 16, y2: B }));
  svg.appendChild(svgEl("text", { class: "ch-zone-text", x: (L + X(TODAY_INDEX)) / 2, y: 40, "text-anchor": "middle" }, "HISTORICAL (Actual)"));
  svg.appendChild(svgEl("text", { class: "ch-zone-text", x: (X(TODAY_INDEX) + R) / 2, y: 40, "text-anchor": "middle" }, "FORECAST (Projected)"));

  const pathForPoints = (points, splitGaps) => {
    let path = "";
    points.forEach((point, index) => {
      const start = index === 0 || (splitGaps && point[0] - points[index - 1][0] > 1);
      path += (start ? "M" : " L") + X(point[0]).toFixed(1) + " " + Y(point[1]).toFixed(1);
    });
    return path;
  };
  svg.appendChild(svgEl("path", { class: "ch-forecast", d: pathForPoints(projected, false) }));
  if (actual.length) svg.appendChild(svgEl("path", { class: "ch-actual", pathLength: 1, d: pathForPoints(actual, true) }));

  const futureProjected = projected.slice(1);
  const peakActual = actual.length ? actual.reduce((peak, point) => point[1] > peak[1] ? point : peak) : null;
  const peakForecast = futureProjected.reduce((peak, point) => point[1] > peak[1] ? point : peak);
  const details = document.getElementById("chartPointDetail");
  const defaultDetail = "Only dated IMS sold quantities are plotted. Forecast uses " + series.historyDays + " distinct observed days; daily forecast points are rounded to whole units, and seven-day totals are rounded up for planning.";
  if (details) details.textContent = defaultDetail;
  const peakEntries = (peakActual ? [{ point: peakActual, type: "actual" }] : []).concat([{ point: peakForecast, type: "forecast" }]);
  const peakCallouts = peakEntries.map(({ point, type }) => {
    const labelWidth = 164;
    const labelHeight = 42;
    const pointX = X(point[0]);
    const pointY = Y(point[1]);
    const labelX = type === "actual" ? Math.max(8, pointX - labelWidth - 12) : Math.min(W - labelWidth - 8, pointX + 14);
    const labelY = pointY < 104 ? Math.min(H - labelHeight - 8, pointY + 16) : Math.max(50, pointY - labelHeight - 16);
    return { point, type, pointX, pointY, labelX, labelY, labelWidth, labelHeight };
  });
  const connectors = svgEl("g", { class: "ch-peak-connectors", "aria-hidden": "true" });
  peakCallouts.forEach(({ type, pointX, pointY, labelX, labelY, labelWidth, labelHeight }) => {
    const anchorX = type === "actual" ? labelX + labelWidth : labelX;
    const anchorY = pointY < labelY ? labelY : pointY > labelY + labelHeight ? labelY + labelHeight : labelY + labelHeight / 2;
    const dx = pointX - anchorX;
    const dy = pointY - anchorY;
    const length = Math.max(1, Math.hypot(dx, dy));
    const endX = pointX - (dx / length) * 10;
    const endY = pointY - (dy / length) * 10;
    const wing = 4;
    connectors.appendChild(svgEl("path", {
      class: "ch-peak-connector ch-peak-connector-" + type,
      d: "M" + anchorX + " " + anchorY + " L" + endX.toFixed(1) + " " + endY.toFixed(1),
    }));
    connectors.appendChild(svgEl("polygon", {
      class: "ch-peak-arrow ch-peak-arrow-" + type,
      points: [pointX + "," + pointY, (endX - dy / length * wing).toFixed(1) + "," + (endY + dx / length * wing).toFixed(1),
        (endX + dy / length * wing).toFixed(1) + "," + (endY - dx / length * wing).toFixed(1)].join(" "),
    }));
  });
  svg.appendChild(connectors);

  const dots = svgEl("g", { class: "ch-dots" });
  peakCallouts.forEach(({ type, point }) => dots.appendChild(svgEl("circle", {
    class: "ch-peak-halo ch-peak-halo-" + type, cx: X(point[0]), cy: Y(point[1]), r: 10, "aria-hidden": "true",
  })));
  const allPoints = actual.map((point) => ({ point, type: "actual" })).concat(futureProjected.map((point) => ({ point, type: "forecast" })));
  allPoints.forEach(({ point, type }) => {
    const isPeak = (type === "actual" && peakActual === point) || (type === "forecast" && peakForecast === point);
    const name = type === "actual" ? "Actual" : "Forecast";
    const pointValue = type === "actual" ? formatDemand(point[1]) : formatForecastUnits(point[1]);
    const dateLabel = labels[Math.round(point[0])];
    const circle = svgEl("circle", {
      class: "ch-point ch-dot-" + type + (isPeak ? " is-peak" : ""),
      cx: X(point[0]), cy: Y(point[1]), r: isPeak ? 6.5 : 5, tabindex: 0, role: "button",
      "aria-label": name + " demand: " + pointValue + " units on " + dateLabel,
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
      const tip = svgEl("g", { class: "ch-hover-tooltip ch-hover-tooltip-" + type, "aria-hidden": "true", "pointer-events": "none" });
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
    const label = svgEl("g", { class: "ch-peak-callout ch-peak-callout-" + type, "aria-hidden": "true" });
    label.appendChild(svgEl("rect", { x: labelX, y: labelY, width: labelWidth, height: labelHeight, rx: 8 }));
    label.appendChild(svgEl("text", { class: "ch-peak-title", x: labelX + 11, y: labelY + 15 }, (type === "actual" ? "Actual" : "Forecast") + " peak"));
    label.appendChild(svgEl("text", { class: "ch-peak-value", x: labelX + 11, y: labelY + 32 }, formatForecastUnits(point[1]) + " units · " + labels[Math.round(point[0])]));
    svg.appendChild(label);
  });

  host.setAttribute("aria-busy", "false");
  host.replaceChildren(svg);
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
    body.innerHTML = '<tr><td class="muted ta-center" colspan="7" role="status">Loading live IMS forecast&hellip;</td></tr>';
    chart.setAttribute("aria-busy", "true");
    setChartState("Loading dated IMS sold-quantity history…", { loading: true });
    syncErrorMessage = "";
    forecastStateMessage = "Loading forecast from the Apuya DSS IMS mirror…";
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
      void load();
    });
    document.addEventListener("daterange:change", (event) => {
      const detail = event.detail || {};
      if (!(detail.start instanceof Date) || !(detail.end instanceof Date)) return;
      analyticsCustomForecastRange = { start: detail.start, end: detail.end };
      void load();
    });
  }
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
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void load();
  });
  window.addEventListener("pagehide", () => {
    stopUpdates();
    window.clearInterval(dayTimer);
  }, { once: true });
  void load();
}

/* ------------------------------------------------------------------
   Delivery map and verified cluster results
   ------------------------------------------------------------------ */
// Keep the map centered on Daet until saved trip routes provide bounds.
const OSM_HOME = { lat: 14.1122, lng: 122.9553, zoom: 10 };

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
  if (!host) return;
  const clusterButtons = document.querySelector(".cl-btns");
  if (clusterButtons) clusterButtons.hidden = clusters.length === 0;
  if (clusters.length === 0 && details.panel) {
    details.panel.classList.add("is-empty");
    details.code.textContent = "CL";
    details.name.textContent = "No cluster data";
    details.message.textContent = "Verified branch coordinates and cluster results are not stored in the database yet.";
    details.branches.textContent = "—";
    details.priority.textContent = "—";
    details.efficiency.textContent = "—";
    if (caption) caption.textContent = "No verified delivery-cluster results are stored yet.";
  }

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
      const geo = c.geo;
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
    const showAllClustersButton = bar.querySelector('[data-act="all"]');
    showAllClustersButton.disabled = points.length === 0;
    if (!points.length) showAllClustersButton.title = "No verified delivery clusters are available.";
    if (controlsHost) controlsHost.appendChild(bar);
    if (clusters.length) {
      const priorityLegend = document.createElement("div");
      priorityLegend.className = "cluster-priority-legend";
      priorityLegend.setAttribute("aria-label", "Cluster priority legend");
      priorityLegend.innerHTML =
        '<strong class="map-legend-title">Cluster priority</strong>' +
        '<span class="cluster-priority-item"><i class="cluster-priority-dot priority-high"></i>High</span>' +
        '<span class="cluster-priority-item"><i class="cluster-priority-dot priority-medium"></i>Medium</span>' +
        '<span class="cluster-priority-item"><i class="cluster-priority-dot priority-low"></i>Low / Flex</span>';
      if (controlsHost) controlsHost.appendChild(priorityLegend);
    }
    showAllClustersButton.addEventListener("click", () => {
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
  if (/dss_recommendation_actions|set_dss_recommendation_status|schema cache|permission denied|row-level security|42501|42p01|42883/i.test(message)) {
    return "The DSS recommendation database setup is missing or your account lacks access. Apply the recommendation migration and check Decision Recommendations permission, then retry.";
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
    const pending = recommendations.filter((item) => !decisions.has(item.key)).length;
    pendingChip.textContent = pending + " Pending Approval";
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
    updatePendingCount();
    panel.setAttribute("aria-busy", "false");

    const searchInput = document.getElementById("pageSearch");
    if (searchInput) searchInput.dispatchEvent(new Event("input", { bubbles: true }));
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
    panel.setAttribute("aria-busy", "false");
  }

  function showError(error) {
    const message = recommendationErrorMessage(error);
    pendingChip.textContent = "Unavailable";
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
      setMessage("Loading recommendations from IMS…", { busy: true });
    } else {
      panel.setAttribute("aria-busy", "true");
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

  document.addEventListener("apuya:filters-applied", () => {
    if (!hasLoaded || !recommendations.length) return;
    const visible = Array.from(panel.querySelectorAll(".rec-card")).some((card) => !card.hidden);
    noMatchMessage.hidden = visible;
  });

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

document.addEventListener("DOMContentLoaded", () => {
  initLiveDemandForecast();
  initClusters();
  initRecommendations();
  focusRecFromHash();
  window.addEventListener("hashchange", focusRecFromHash);
});
