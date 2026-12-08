/* =========================================================
   APUYA DSS — IMS INTEGRATION & VALIDATION
   CSV-based exchange bridge + sync monitoring + validation.
   The source IMS pushes events to the DSS mirror; this page only reads them.
   ========================================================= */
(() => {
  "use strict";

  const STORAGE_KEY = "apuya.ims.integration.v1";
  const REFERENCE_STORAGE_KEY = "apuya.ims.reference-cache.v1";
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);
  const setModeNote = (tone, message) => {
    const note = $("imsModeNote");
    if (!note) return;
    note.className = "ims-mode-note " + tone;
    const copy = note.querySelector(".ims-mode-copy");
    if (copy) copy.textContent = message;
    note.title = message;
    note.setAttribute("aria-busy", String(tone === "is-loading"));
  };

  const todayISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const dateAgo = (days) => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const stampAgo = (hours) => new Date(Date.now() - hours * 3600000).toISOString();

  function localDateKey(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function parseFilterDate(value) {
    const raw = String(value || "").trim();
    if (!raw) return null;
    const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 12, 0, 0);
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const state = {
    runs: [],
    records: [],
    liveRows: [],
    referenceRows: [],
    remote: false,
    liveHasEvents: false,
    realtimeChannel: null,
    realtimeDebounce: 0,
    realtimePoll: 0,
    remoteUnavailable: false,
    moduleReadError: null,
    syncReadError: null,
    validationReadError: null,
    liveFeedAvailable: false,
    liveFeedError: null,
    lastCheckedAt: null,
    customDateBounds: null,
    filterDate: "",
    filterBranch: "",
    loading: false,
    user: null,
    branch: "",
    role: "owner"
  };

  function demoState() {
    const received = [1240, 874, 1060, 0, 1195, 180, 160, 80, 31];
    const sources = ["IMS Inventory", "Transaction CSV", "IMS Inventory", "Transaction CSV", "IMS Inventory",
      "Transaction CSV", "IMS Inventory", "Transaction CSV", "IMS Inventory"];
    const runs = received.map((count, i) => ({
      id: `demo-run-${i + 1}`,
      sync_code: `#${String(942 - i).padStart(4, "0")}`,
      source_name: sources[i],
      source_type: "CSV",
      started_at: stampAgo(i * 3 + 1),
      completed_at: stampAgo(i * 3 + 0.9),
      records_received: count,
      records_matched: i === 3 ? 0 : Math.round(count * 0.89),
      records_mismatched: i === 3 ? 0 : Math.round(count * 0.03),
      records_pending: i === 3 ? 0 : count - Math.round(count * 0.89) - Math.round(count * 0.03),
      status: i === 3 ? "failed" : "success",
      message: i === 3 ? "Sample failed transfer" : "Sample synchronization completed",
      scope_branch: null
    }));

    const records = [
      {
        id: "demo-txn-8821", sync_run_id: "demo-run-1", external_transaction_id: "#T-8821",
        branch: "Daet", transaction_date: dateAgo(0), product_type: "Gasul", cylinder_size: "11kg",
        quantity: 240, total_amount: 0, validation_status: "mismatched",
        validation_note: "Quantity variance: IMS 240, DSS 228 (12-unit difference).",
        validated_by: "", validated_at: null, dss_transaction_id: "DSS-8821"
      },
      {
        id: "demo-txn-8820", sync_run_id: "demo-run-2", external_transaction_id: "#T-8820",
        branch: "San Lorenzo Ruiz", transaction_date: dateAgo(0), product_type: "Solane", cylinder_size: "11kg",
        quantity: 180, total_amount: 0, validation_status: "matched",
        validation_note: "All compared fields match.", validated_by: "J. Santos", validated_at: stampAgo(4), dss_transaction_id: "DSS-8820"
      },
      {
        id: "demo-txn-8819", sync_run_id: "demo-run-3", external_transaction_id: "#T-8819",
        branch: "Pambuhan", transaction_date: dateAgo(1), product_type: "Gasul", cylinder_size: "11kg",
        quantity: 320, total_amount: 0, validation_status: "matched",
        validation_note: "All compared fields match.", validated_by: "R. Cruz", validated_at: stampAgo(25), dss_transaction_id: "DSS-8819"
      },
      {
        id: "demo-txn-8818", sync_run_id: "demo-run-5", external_transaction_id: "#T-8818",
        branch: "Basud", transaction_date: dateAgo(1), product_type: "Solane", cylinder_size: "5kg",
        quantity: 45, total_amount: 0, validation_status: "matched",
        validation_note: "All compared fields match.", validated_by: "M. Reyes", validated_at: stampAgo(28), dss_transaction_id: "DSS-8818"
      },
      {
        id: "demo-txn-8817", sync_run_id: "demo-run-5", external_transaction_id: "#T-8817",
        branch: "Magang", transaction_date: dateAgo(2), product_type: "Gasul", cylinder_size: "50kg",
        quantity: 45, total_amount: 0, validation_status: "matched",
        validation_note: "All compared fields match.", validated_by: "M. Reyes", validated_at: stampAgo(50), dss_transaction_id: "DSS-8817"
      }
    ];
    return { runs, records, referenceRows: [] };
  }

  function readLocal() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (saved && Array.isArray(saved.runs) && Array.isArray(saved.records)) return saved;
    } catch (_) { /* use seed */ }
    const seeded = demoState();
    writeLocal(seeded);
    return seeded;
  }

  function writeLocal(data) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (error) {
      console.warn("[APUYA IMS] Local storage unavailable:", error);
    }
  }

  function readReferenceCache() {
    try {
      const rows = JSON.parse(localStorage.getItem(REFERENCE_STORAGE_KEY) || "[]");
      return Array.isArray(rows) ? rows : [];
    } catch (_) {
      return [];
    }
  }

  function writeReferenceCache(rows) {
    try {
      localStorage.setItem(REFERENCE_STORAGE_KEY, JSON.stringify(rows));
    } catch (error) {
      console.warn("[APUYA IMS] DSS reference cache could not be saved:", error);
    }
  }

  async function supabaseRequest(table, options = {}) {
    const config = window.APUYA_CONFIG || {};
    const base = String(config.SUPABASE_URL || "").replace(/\/+$/, "");
    if (!base || !config.SUPABASE_ANON_KEY) throw new Error("Supabase is not configured.");

    const token = await window.Data?.auth?.token?.();
    if (!token) throw new Error("Your session has expired. Please sign in again.");

    const headers = {
      apikey: config.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    };

    const response = await fetch(`${base}/rest/v1/${table}${options.query || ""}`, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });

    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (_) { body = text; }

    if (!response.ok) {
      const error = new Error(body?.message || body?.hint || body?.details || `Database request failed (${response.status}).`);
      error.status = response.status;
      error.code = body?.code || "";
      throw error;
    }
    return body;
  }

  async function loadRemote() {
    const [runsResult, recordsResult] = await Promise.allSettled([
      supabaseRequest("ims_sync_runs", { query: "?select=*&order=started_at.desc&limit=50" }),
      supabaseRequest("ims_transaction_records", { query: "?select=*&order=transaction_date.desc&limit=1000" })
    ]);
    state.runs = runsResult.status === "fulfilled" && Array.isArray(runsResult.value) ? runsResult.value : [];
    state.records = recordsResult.status === "fulfilled" && Array.isArray(recordsResult.value) ? recordsResult.value : [];
    state.syncReadError = runsResult.status === "rejected" ? runsResult.reason : null;
    state.validationReadError = recordsResult.status === "rejected" ? recordsResult.reason : null;
    state.moduleReadError = state.syncReadError || state.validationReadError;
    state.remote = true;
    state.remoteUnavailable = false;
  }

  async function loadLiveRecords() {
    const client = window.Data?.client;
    if (window.Data?.mode !== "supabase" || !client) {
      state.liveRows = [];
      state.liveHasEvents = false;
      state.liveFeedAvailable = false;
      state.liveFeedError = null;
      return;
    }
    const { data, error } = await client
      .from("ims_live_records")
      .select("source_table,source_record_id,branch,source_event_at,record_data,is_deleted")
      .eq("is_deleted", false)
      .order("source_event_at", { ascending: false })
      .limit(300);
    if (error) throw error;
    state.liveRows = Array.isArray(data) ? data : [];
    state.liveFeedAvailable = true;
    state.liveFeedError = null;
    state.lastCheckedAt = new Date().toISOString();
    state.liveHasEvents = state.liveRows.length > 0;
  }

  async function reloadMonitorData() {
    const [moduleResult, liveResult] = await Promise.allSettled([loadRemote(), loadLiveRecords()]);
    if (moduleResult.status === "rejected") state.moduleReadError = moduleResult.reason;
    if (liveResult.status === "rejected") {
      state.liveRows = [];
      state.liveFeedAvailable = false;
      state.liveFeedError = liveResult.reason;
      state.liveHasEvents = false;
    }
    render();
  }

  function scheduleRealtimeReload() {
    window.clearTimeout(state.realtimeDebounce);
    state.realtimeDebounce = window.setTimeout(() => {
      void reloadMonitorData().catch((error) => console.warn("[APUYA IMS] Live feed refresh failed:", error));
    }, 250);
  }

  function startRealtimePolling() {
    if (state.realtimePoll) return;
    state.realtimePoll = window.setInterval(() => {
      if (!document.hidden && window.Data?.mode === "supabase") {
        void reloadMonitorData().catch((error) => console.warn("[APUYA IMS] Poll refresh failed:", error));
      }
    }, 30000);
  }

  function stopRealtimePolling() {
    window.clearInterval(state.realtimePoll);
    state.realtimePoll = 0;
  }

  function connectRealtime() {
    const client = window.Data?.client;
    if (window.Data?.mode !== "supabase" || !client || state.realtimeChannel) return;
    state.realtimeChannel = client
      .channel("dss-ims-live-feed")
      .on("postgres_changes", { event: "*", schema: "public", table: "ims_live_records" }, scheduleRealtimeReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "ims_sync_runs" }, scheduleRealtimeReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "ims_transaction_records" }, scheduleRealtimeReload)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          stopRealtimePolling();
          renderConnectionStatus();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          // A realtime subscription can be unavailable while the authenticated
          // live-feed query still works. Keep connection state tied to that query.
          startRealtimePolling();
          renderConnectionStatus();
        }
      });
  }

  function cleanupRealtime() {
    window.clearTimeout(state.realtimeDebounce);
    state.realtimeDebounce = 0;
    stopRealtimePolling();
    const client = window.Data?.client;
    if (state.realtimeChannel && client && typeof client.removeChannel === "function") {
      client.removeChannel(state.realtimeChannel);
    }
    state.realtimeChannel = null;
  }

  async function loadData() {
    state.user = window.Data?.user || null;
    state.role = state.user?.role || "owner";
    state.branch = state.user?.branch || "";
    const cachedReferences = readReferenceCache();
    state.referenceRows = state.role === "owner"
      ? cachedReferences
      : cachedReferences.filter((row) => String(row.branch || "").toLowerCase() === state.branch.toLowerCase());

    if (window.Data?.mode === "supabase") {
      // Online mode must never replace real empty/error results with seeded demo data.
      // Read the API mirror separately so an older CSV module table cannot hide a live IMS feed.
      state.remote = true;
      const [moduleResult, liveResult] = await Promise.allSettled([loadRemote(), loadLiveRecords()]);
      if (moduleResult.status === "rejected") {
        state.moduleReadError = moduleResult.reason;
        console.warn("[APUYA IMS] Optional CSV validation tables are unavailable:", moduleResult.reason);
      }
      if (liveResult.status === "rejected") {
        state.liveRows = [];
        state.liveFeedAvailable = false;
        state.liveFeedError = liveResult.reason;
        state.liveHasEvents = false;
        console.warn("[APUYA IMS] Live feed is not available:", liveResult.reason);
      }
      connectRealtime();
      return;
    }

    const local = readLocal();
    state.runs = local.runs;
    state.records = local.records;
    state.referenceRows = local.referenceRows || [];
    state.remote = false;
  }

  function formatDate(value) {
    if (!value) return "—";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
  }

  function formatTime(value) {
    if (!value) return "—";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleTimeString("en-PH", { hour: "2-digit", minute: "2-digit", hour12: false });
  }

  function statusLabel(status) {
    const labels = { success: "Success", warning: "Warning", failed: "Failed",
      matched: "Matched", mismatched: "Mismatched", pending: "Pending", reviewed: "Reviewed" };
    return labels[status] || status || "Pending";
  }

  function sourceEventSummary(rows) {
    const labels = {
      inventory_entries: "Inventory",
      tank_transactions: "Tank movements",
      daily_reports: "Daily reports"
    };
    const latestBySource = new Map();
    (rows || []).forEach((row) => {
      const source = row.source_table;
      const timestamp = Date.parse(row.source_event_at || "");
      if (!labels[source] || !Number.isFinite(timestamp)) return;
      if (!latestBySource.has(source) || timestamp > latestBySource.get(source).timestamp) {
        latestBySource.set(source, { timestamp, value: new Date(timestamp) });
      }
    });
    return Object.entries(labels).map(([source, label]) => {
      const latest = latestBySource.get(source);
      const value = latest
        ? `${formatDate(latest.value.toISOString())} ${formatTime(latest.value.toISOString())}`
        : "no event received";
      return `${label}: ${value}`;
    }).join(" · ");
  }

  function showToast(message, type = "success") {
    if (window.Portal?.toast) {
      window.Portal.toast(message);
      return;
    }
    const host = $("imsToast");
    if (host) {
      host.textContent = message;
      host.dataset.type = type;
      host.hidden = false;
      setTimeout(() => { host.hidden = true; }, 3500);
    }
  }

  const LIVE_REVIEWED_KEY = "apuya.ims.liveReviewed.v1";

  function loadLiveReviewed() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LIVE_REVIEWED_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveLiveReviewed(map) {
    try {
      localStorage.setItem(LIVE_REVIEWED_KEY, JSON.stringify(map || {}));
    } catch {
      /* ignore storage errors */
    }
  }

  function buildLiveValidationRecords(liveRows, reviewedMap) {
    if (!Array.isArray(liveRows) || liveRows.length === 0) return [];
    const catalog = window.ApuyaImsCatalog;
    const reviewed = reviewedMap && typeof reviewedMap === "object" ? reviewedMap : {};
    return liveRows.slice(0, 100).map((row, index) => {
      const data = row && row.record_data && typeof row.record_data === "object" ? row.record_data : {};
      const sourceTable = String(row && row.source_table || "");
      const rawId = String(row && (row.source_record_id || row.id) || (index + 1));
      const shortId = rawId.replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase() || String(index + 1);
      const id = "live:" + rawId;
      const prefix = sourceTable === "tank_transactions" ? "TNK-" : sourceTable === "inventory_entries" ? "INV-" : "RPT-";
      const branch = (catalog?.branchLabel ? catalog.branchLabel(row.branch || data.branch_name || data.branch) : (row.branch || data.branch_name || data.branch)) || "—";
      const product = (catalog?.productLabel ? catalog.productLabel(data.product || data.product_name) : (data.product || data.product_name)) || (sourceTable === "daily_reports" ? "Daily Report" : "—");
      const txDate = data.entry_date || data.report_date || row.source_event_at || row.synced_at || "";

      let quantity = 0;
      let status = "matched";
      let note = "Live IMS mirror record verified.";

      if (sourceTable === "inventory_entries") {
        const beginning = Number(data.beginning_stock);
        const added = Number(data.added_stock || 0);
        const refill = Number(data.refill_stock || 0);
        const fullIn = Number(data.full_in || 0);
        const fullOut = Number(data.full_out || 0);
        const sold = Number(data.sold || 0);
        const defective = Number(data.defective || 0);
        const actual = Number(data.actual_count);
        quantity = Number.isFinite(sold) && sold > 0 ? sold : (Number.isFinite(actual) ? actual : 0);

        if (!Number.isFinite(actual) || actual < 0) {
          status = "mismatched";
          note = "Quantity variance: invalid or missing actual stock count.";
        } else if (Number.isFinite(beginning)) {
          const expected = beginning + added + refill + fullIn - fullOut - sold - defective;
          const diff = actual - expected;
          if (diff !== 0) {
            const sign = diff > 0 ? "+" : "";
            status = "mismatched";
            note = `Quantity variance: IMS actual ${actual} vs expected ${expected} (${sign}${diff})`;
          } else if (actual === 0) {
            status = "pending";
            note = "Zero remaining stock recorded; verify physical count.";
          } else {
            status = "matched";
            note = `Live IMS balance verified (${actual} remaining).`;
          }
        } else if (actual === 0) {
          status = "pending";
          note = "Zero remaining stock recorded; verify physical count.";
        }
      } else if (sourceTable === "tank_transactions") {
        const released = Number(data.empties_released || 0);
        const returned = Number(data.empties_returned || 0);
        quantity = Number(data.quantity ?? (released + returned)) || 0;
        if (released < 0 || returned < 0 || branch === "—") {
          status = "mismatched";
          note = "Quantity variance: invalid tank movement values.";
        } else {
          status = "matched";
          note = `Synced tank movement verified (Released ${released}, Returned ${returned}).`;
        }
      }

      const rev = reviewed[id];
      return {
        id,
        source: "live",
        external_transaction_id: prefix + shortId,
        branch,
        product_type: product,
        cylinder_size: "",
        quantity,
        total_amount: null,
        transaction_date: txDate,
        validation_status: rev ? "reviewed" : status,
        validation_note: note,
        validated_by: rev ? rev.validated_by : (status === "matched" ? "IMS Mirror" : ""),
        validated_at: rev ? rev.validated_at : (status === "matched" ? (row.source_event_at || null) : null),
      };
    });
  }

  function activeValidationRecords() {
    if (state.records.length > 0) return state.records;
    return buildLiveValidationRecords(state.liveRows, loadLiveReviewed());
  }

  function render() {
    const runs = [...state.runs].sort((a, b) => new Date(b.started_at) - new Date(a.started_at));
    const records = [...activeValidationRecords()].sort((a, b) => new Date(b.transaction_date) - new Date(a.transaction_date));
    state.liveHasEvents = state.liveRows.length > 0;
    const totalReceived = runs.reduce((sum, run) => sum + Number(run.records_received || 0), 0);
    const successfulRuns = runs.filter((run) => run.status === "success" || run.status === "warning").length;
    const rate = runs.length ? Math.round((successfulRuns / runs.length) * 100) : 0;
    const todayRuns = runs.filter((run) => localDateKey(run.started_at) === todayISO());
    const todaySuccesses = todayRuns.filter((run) => run.status === "success" || run.status === "warning").length;
    const todayFailures = todayRuns.filter((run) => run.status === "failed").length;
    const todayTotal = todaySuccesses + todayFailures;
    const todayRate = todayTotal ? Math.round((todaySuccesses / todayTotal) * 100) : 0;
    const mismatches = records.filter((r) => r.validation_status === "mismatched").length;
    const pending = records.filter((r) => r.validation_status === "pending").length;
    const latest = runs[0];

    $("imsLastSync").textContent = latest ? `${formatDate(latest.started_at)} · ${formatTime(latest.started_at)}` : "No sync yet";
    $("imsRecordsReceived").textContent = totalReceived.toLocaleString("en-PH");
    $("imsSyncRate").textContent = `${rate}%`;
    $("imsRateDonut").style.setProperty("--rate", `${rate}%`);
    $("imsRateDonutLarge").classList.toggle("has-data", todayTotal > 0);
    $("imsRateDonutLarge").style.setProperty("--success", `${todayTotal ? (todaySuccesses / todayTotal) * 100 : 0}%`);
    $("imsRateDonutLarge").style.setProperty("--failed", `${todayTotal ? (todayFailures / todayTotal) * 100 : 0}%`);
    $("imsRateLargeText").textContent = todayTotal ? `${todayRate}%` : "—";
    $("imsTodaySuccessCount").textContent = `${todaySuccesses} ${todaySuccesses === 1 ? "sync" : "syncs"}`;
    $("imsTodayFailedCount").textContent = `${todayFailures} ${todayFailures === 1 ? "sync" : "syncs"}`;
    $("imsLastSyncStatusSide").textContent = latest ? statusLabel(latest.status) : "Awaiting data";
    $("imsMismatchCount").textContent = mismatches.toLocaleString("en-PH");
    $("imsPendingCount").textContent = pending.toLocaleString("en-PH");
    $("imsSyncCount").textContent = runs.length.toLocaleString("en-PH");
    $("imsDiscrepancyBadge").textContent = `${mismatches} ${mismatches === 1 ? "Discrepancy" : "Discrepancies"}`;

    if (window.Data?.mode === "supabase" && state.liveFeedAvailable && state.liveHasEvents) {
      setModeNote("is-connected", "Use the header link to confirm pending IMS updates. Check Feed reloads records already synced to DSS.");
    } else if (window.Data?.mode === "supabase" && state.liveFeedAvailable) {
      setModeNote("is-demo", "DSS mirror is reachable, but no source events are visible to this account yet. Check the IMS outbox if a saved record is missing.");
    } else if (window.Data?.mode === "supabase") {
      setModeNote("is-error", "The DSS mirror could not be reached. Use Check Feed to retry the read.");
    } else if (state.remoteUnavailable) {
      setModeNote("is-demo", "Module database tables are not installed yet. Demo data is stored in this browser until the SQL setup is completed.");
    } else {
      setModeNote("is-demo", "Offline demo mode; records are saved in this browser.");
    }

    const syncBody = $("imsSyncBody");
    Portal.finishTableLoad(syncBody);
    if (!runs.length && state.syncReadError) {
      Portal.beginTableLoad(syncBody, 5, "Loading sync history")
        .fail("Could not load sync history.", () => { void refreshData(); });
    } else {
      syncBody.innerHTML = runs.map((run) => {
        const syncCode = run.sync_code || String(run.id || "").slice(0, 8);
        return '<tr data-filter-item data-date="' + esc(run.started_at || "") + '" data-branch="' + esc(run.scope_branch || "") + '">' +
          '<td><strong title="' + esc(syncCode) + '">' + esc(syncCode) + '</strong></td>' +
          '<td>' + esc(run.source_name || "IMS") + '</td>' +
          '<td>' + esc(formatTime(run.started_at)) + '</td>' +
          '<td>' + Number(run.records_received || 0).toLocaleString("en-PH") + '</td>' +
          '<td><span class="ims-status ' + esc(run.status) + '">' + esc(statusLabel(run.status)) + '</span></td>' +
          '</tr>';
      }).join("") || '<tr><td colspan="5" class="ims-empty">' +
        (state.liveFeedAvailable ? "No IMS sync events have arrived yet. Use the header link to review pending updates." : "No sync history is available. Select Check Feed to retry reading the DSS mirror.") +
        '</td></tr>';
    }

    const filter = $("imsValidationFilter").value;
    const visibleRecords = records.filter((record) => !filter || record.validation_status === filter);
    const transactionBody = $("imsTransactionBody");
    Portal.finishTableLoad(transactionBody);
    if (!records.length && state.validationReadError) {
      Portal.beginTableLoad(transactionBody, 8, "Loading validation records")
        .fail("Could not load validation records.", () => { void refreshData(); });
    } else transactionBody.innerHTML = visibleRecords.map((record) => {
      const status = record.validation_status || "pending";
      const note = record.validation_note || "";
      const statusText = status === "mismatched" && /quantity variance/i.test(note)
        ? `Mismatch (${note.match(/\(([^)]+)\)/)?.[1] || "Review"})`
        : statusLabel(status);
      return `
        <tr data-filter-item data-date="${esc(record.transaction_date || "")}" data-branch="${esc(record.branch || "")}">
          <td><strong>${esc(record.external_transaction_id || "—")}</strong></td>
          <td>${esc(record.branch || "—")}</td>
          <td>${esc([record.product_type, record.cylinder_size].filter(Boolean).join(" · ") || "—")}</td>
          <td>${Number(record.quantity || 0).toLocaleString("en-PH")}</td>
          <td><span class="ims-status ${esc(status)}" title="${esc(note)}">${esc(statusText)}</span></td>
          <td>${esc(record.validated_by || "Pending")}</td>
          <td>${esc(formatDate(record.transaction_date))}</td>
          <td class="ims-action-cell">
            ${status === "reviewed"
              ? `<span class="ims-reviewed-label">Reviewed</span>`
              : `<button class="ims-row-action" type="button" data-review="${esc(record.id)}">Review</button>`}
          </td>
        </tr>`;
    }).join("") || `<tr><td colspan="8" class="ims-empty">${window.Data?.mode === "supabase" ? "No imported transaction rows yet. The live IMS mirror sends inventory, tank movement, and daily report records; use Import CSV to validate an external file." : "No transaction records match this filter."}</td></tr>`;

    const noValidation = $("imsNoValidation");
    if (noValidation) {
      noValidation.hidden = Boolean(state.validationReadError) || records.length === 0 || visibleRecords.length > 0;
    }
    $("imsLastSyncStatus").textContent = latest ? statusLabel(latest.status) : (state.liveFeedAvailable ? "Waiting for IMS" : "Unavailable");
    $("imsConnectionState").textContent = state.liveFeedAvailable ? (state.liveHasEvents ? "DSS mirror available" : "Waiting for source events") : "DSS mirror unavailable";
    $("imsConnectionState").className = `ims-connection-pill ${state.liveFeedAvailable ? (state.liveHasEvents ? "is-connected" : "is-pending") : "is-error"}`;
    $("imsRefreshStamp").textContent = state.lastCheckedAt ? `Checked ${formatTime(state.lastCheckedAt)}` : latest ? `Updated ${formatTime(latest.started_at)}` : "No live check yet";
    const modalPill = $("imsModalConnectionState");
    const modalMessage = $("imsModalConnectionMessage");
    if (modalPill) {
      modalPill.textContent = state.liveFeedAvailable ? (state.liveHasEvents ? "DSS mirror available" : "Mirror ready · waiting for source events") : "DSS mirror unavailable";
      modalPill.className = `ims-connection-pill ${state.liveFeedAvailable ? (state.liveHasEvents ? "is-connected" : "is-pending") : "is-error"}`;
    }
    if (modalMessage) {
      modalMessage.textContent = state.liveFeedAvailable
        ? `${sourceEventSummary(state.liveRows)}. These timestamps describe events visible to your account. Check Feed only rereads DSS; it does not start a sync job in IMS. Use the header link to review and confirm pending updates.`
        : "The DSS mirror could not be read. Check your connection, session, or IMS Sync permission, then select Check Feed to retry.";
    }
    renderBranchFilter();
    renderLiveRecords();
    applyPageFilters();
  }

  function renderConnectionStatus() {
    const pill = $("imsConnectionState");
    if (!pill) return;
    pill.textContent = state.liveFeedAvailable ? (state.liveHasEvents ? "DSS mirror available" : "Waiting for source events") : "DSS mirror unavailable";
    pill.className = `ims-connection-pill ${state.liveFeedAvailable ? (state.liveHasEvents ? "is-connected" : "is-pending") : "is-error"}`;
  }

  function renderBranchFilter() {
    const select = $("imsBranchFilter");
    if (!select) return;
    const selected = select.value;
    const catalog = window.ApuyaImsCatalog;
    const user = window.Data?.user;
    const allBranches = !user || ["owner", "admin"].includes(user.role);
    const branches = new Map();
    for (const [, name] of catalog.branches) {
      if (allBranches || catalog.branchKey(name) === catalog.branchKey(user.branch)) {
        branches.set(catalog.branchKey(name), name);
      }
    }
    for (const row of [...state.liveRows, ...state.runs, ...state.records]) {
      const name = row.branch || row.scope_branch;
      const key = catalog.branchKey(name);
      if (key && key !== "MAIN" && !branches.has(key)) branches.set(key, catalog.branchLabel(name));
    }
    select.replaceChildren(new Option("All branches", ""));
    for (const [key, name] of branches) select.add(new Option(catalog.branchOptionLabel(name), key));
    if (branches.has(selected)) select.value = selected;
  }

  function dateRangeBounds() {
    const controlValue = $("dateRange")?.value || "";
    if (controlValue === "custom-applied") return state.customDateBounds;
    const value = controlValue || state.filterDate || "";
    if (!value) return null;
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    const start = new Date(end);
    if (value === "today") {
      start.setHours(0, 0, 0, 0);
    } else if (value === "week") {
      const day = (start.getDay() + 6) % 7;
      start.setDate(start.getDate() - day);
      start.setHours(0, 0, 0, 0);
    } else if (value === "7d") {
      start.setDate(start.getDate() - 6);
      start.setHours(0, 0, 0, 0);
    } else if (value === "30d") {
      start.setDate(start.getDate() - 29);
      start.setHours(0, 0, 0, 0);
    } else if (value === "month") {
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
    } else {
      return null;
    }
    return { start, end };
  }

  function applyPageFilters() {
    const query = String($("pageSearch")?.value || "").trim().toLowerCase();
    const catalog = window.ApuyaImsCatalog;
    const rawBranch = state.filterBranch || $("apuyaBranch")?.value || $("imsBranchFilter")?.value || "";
    const branchKey = catalog ? catalog.branchKey(rawBranch) : String(rawBranch).trim().toUpperCase();
    const bounds = dateRangeBounds();
    const isFiltered = Boolean(query || branchKey || bounds);

    document.querySelectorAll("[data-filter-managed] [data-filter-item]").forEach((row) => {
      const rowBranch = catalog ? catalog.branchKey(row.dataset.branch) : String(row.dataset.branch || "").trim().toUpperCase();
      const rowDate = parseFilterDate(row.dataset.date);
      const matchesQuery = !query || row.textContent.toLowerCase().includes(query);
      const matchesBranch = !branchKey || rowBranch === branchKey;
      const matchesDate = !bounds || (rowDate !== null && rowDate >= bounds.start && rowDate <= bounds.end);
      row.hidden = !(matchesQuery && matchesBranch && matchesDate);
    });

    const syncRows = [...document.querySelectorAll("#imsSyncWrap [data-filter-item]")];
    const syncVisible = syncRows.filter((row) => !row.hidden).length;
    const syncLabel = $("imsSyncBatchLabel");
    if (syncLabel) {
      if (!syncRows.length) syncLabel.textContent = "No batches";
      else if (isFiltered) syncLabel.textContent = `${syncVisible} of ${syncRows.length} recent`;
      else syncLabel.textContent = `Latest ${syncRows.length} batches`;
    }
    const noSync = $("imsNoSyncMatch");
    if (noSync) noSync.hidden = !syncRows.length || syncVisible > 0;

    const liveRows = [...document.querySelectorAll("#imsLiveWrap [data-filter-item]")];
    const liveVisible = liveRows.filter((row) => !row.hidden).length;
    const liveCount = $("imsLiveRecordCount");
    if (liveCount) {
      liveCount.textContent = isFiltered && liveRows.length
        ? `${liveVisible.toLocaleString("en-PH")} of ${liveRows.length.toLocaleString("en-PH")}`
        : state.liveRows.length.toLocaleString("en-PH");
    }
    const noLive = $("imsNoLiveMatch");
    if (noLive) noLive.hidden = !liveRows.length || liveVisible > 0;

    const valRows = [...document.querySelectorAll("#imsValidationWrap [data-filter-item]")];
    const valVisible = valRows.filter((row) => !row.hidden).length;
    const noValidation = $("imsNoValidation");
    if (noValidation) {
      if (state.validationReadError || activeValidationRecords().length === 0) {
        noValidation.hidden = true;
      } else if (!valRows.length) {
        noValidation.hidden = false;
      } else {
        noValidation.hidden = valVisible > 0;
      }
    }
  }

  function liveRecordSummary(row) {
    const record = row.record_data || {};
    if (row.source_table === "inventory_entries") {
      return {
        label: `Inventory · ${window.ApuyaImsCatalog.productLabel(record.product) || "Product"}`,
        detail: `Added ${Number(record.added_stock || 0)} · Sold ${Number(record.sold || 0)} · Actual ${Number(record.actual_count || 0)}`,
        date: record.entry_date
      };
    }
    if (row.source_table === "tank_transactions") {
      return {
        label: `Tank movement · ${window.ApuyaImsCatalog.productLabel(record.product) || "Product"}`,
        detail: `${record.rider ? `Rider ${record.rider} · ` : ""}Released ${Number(record.empties_released || 0)} · Returned ${Number(record.empties_returned || 0)}`,
        date: record.entry_date
      };
    }
    return {
      label: "Daily report",
      detail: "Submitted inventory and tank summary",
      date: record.report_date
    };
  }

  function renderLiveRecords() {
    const body = $("imsLiveRecordsBody");
    if (!body) return;
    Portal.finishTableLoad(body);
    if (state.liveFeedError && state.liveRows.length === 0) {
      Portal.beginTableLoad(body, 4, "Loading live IMS records")
        .fail("Could not load live IMS records.", () => { void refreshData(); });
    } else body.innerHTML = state.liveRows.map((row) => {
      const summary = liveRecordSummary(row);
      return `<tr data-filter-item data-date="${esc(summary.date || row.source_event_at)}" data-branch="${esc(row.branch || "")}">
        <td>${esc(window.ApuyaImsCatalog.branchLabel(row.branch) || "—")}</td>
        <td><strong>${esc(summary.label)}</strong><small class="ims-live-detail">${esc(summary.detail)}</small></td>
        <td>${esc(formatDate(summary.date || row.source_event_at))}</td>
        <td>${esc(formatTime(row.source_event_at))}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="4" class="ims-empty">${state.liveFeedAvailable ? "No IMS source events are visible for your account yet. Check the source outbox if a saved record is missing." : "The DSS mirror could not be read. Use Check Feed to retry."}</td></tr>`;
    const count = $("imsLiveRecordCount");
    if (count) count.textContent = state.liveRows.length.toLocaleString("en-PH");
  }

  function parseCSV(text) {
    const rows = [];
    let row = [], cell = "", quoted = false;
    const source = String(text || "").replace(/^\uFEFF/, "");
    for (let i = 0; i < source.length; i += 1) {
      const ch = source[i], next = source[i + 1];
      if (ch === '"' && quoted && next === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = !quoted;
      else if (ch === "," && !quoted) { row.push(cell.trim()); cell = ""; }
      else if ((ch === "\n" || ch === "\r") && !quoted) {
        if (ch === "\r" && next === "\n") i += 1;
        row.push(cell.trim());
        if (row.some((v) => v !== "")) rows.push(row);
        row = []; cell = "";
      } else cell += ch;
    }
    row.push(cell.trim());
    if (row.some((v) => v !== "")) rows.push(row);
    if (rows.length < 2) throw new Error("The CSV file has no transaction rows.");

    const headers = rows.shift().map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
    return rows.map((values) => {
      const obj = {};
      headers.forEach((h, i) => { obj[h] = values[i] ?? ""; });
      return obj;
    });
  }

  function pick(row, aliases) {
    for (const alias of aliases) {
      const key = alias.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (row[key] !== undefined && row[key] !== "") return row[key];
    }
    return "";
  }

  function normalizeDate(value) {
    if (!value) return todayISO();
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) {
      const match = String(value).match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
      if (match) {
        const year = match[3].length === 2 ? `20${match[3]}` : match[3];
        return `${year}-${String(match[1]).padStart(2, "0")}-${String(match[2]).padStart(2, "0")}`;
      }
      throw new Error(`Invalid transaction date: ${value}`);
    }
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function normalizeRows(rawRows) {
    const seen = new Set();
    return rawRows.map((row, index) => {
      const transactionId = pick(row, ["transaction_id", "txn_id", "transaction_no", "reference_no", "reference", "id"]);
      const branch = pick(row, ["branch", "branch_name", "branch_id"]);
      const product = pick(row, ["product_type", "product", "brand", "lpg_product"]);
      const quantityRaw = pick(row, ["quantity", "quantity_sold", "qty", "units"]);
      if (!transactionId || !branch || !product || quantityRaw === "") {
        throw new Error(`Row ${index + 2} is missing Transaction ID, Branch, Product, or Quantity.`);
      }
      const cleanId = String(transactionId).trim();
      const cleanBranch = String(branch).trim();
      const uniqueKey = `${cleanId.toLowerCase()}|${cleanBranch.toLowerCase()}`;
      if (seen.has(uniqueKey)) {
        throw new Error(`Duplicate Transaction ID "${cleanId}" for branch "${cleanBranch}" at row ${index + 2}.`);
      }
      seen.add(uniqueKey);

      const quantity = Number(String(quantityRaw).replace(/,/g, ""));
      if (!Number.isFinite(quantity) || quantity < 0) throw new Error(`Row ${index + 2} has an invalid quantity.`);
      const amountRaw = pick(row, ["total_amount", "amount", "total", "sales_amount"]);
      const amount = amountRaw === "" ? null : Number(String(amountRaw).replace(/[₱,\s]/g, ""));
      if (amount !== null && !Number.isFinite(amount)) throw new Error(`Row ${index + 2} has an invalid amount.`);
      return {
        external_transaction_id: cleanId,
        branch: cleanBranch,
        transaction_date: normalizeDate(pick(row, ["transaction_date", "date", "txn_date", "sales_date"])),
        product_type: String(product).trim(),
        cylinder_size: String(pick(row, ["cylinder_size", "size", "weight"])).trim(),
        quantity: Math.round(quantity),
        total_amount: amount,
        raw_record: row
      };
    });
  }

  function compareRecord(ims, dss) {
    if (!dss) {
      return { validation_status: "mismatched", validation_note: "No matching DSS transaction was found." };
    }
    const differences = [];
    if (String(ims.branch).trim().toLowerCase() !== String(dss.branch).trim().toLowerCase()) differences.push("Branch differs");
    if (String(ims.product_type).trim().toLowerCase() !== String(dss.product_type).trim().toLowerCase()) differences.push("Product differs");
    if (ims.cylinder_size && dss.cylinder_size &&
        ims.cylinder_size.trim().toLowerCase() !== dss.cylinder_size.trim().toLowerCase()) differences.push("Cylinder size differs");
    if (Number(ims.quantity) !== Number(dss.quantity)) differences.push(`Quantity variance: IMS ${ims.quantity}, DSS ${dss.quantity}`);
    if (ims.total_amount != null && dss.total_amount != null &&
        Math.abs(Number(ims.total_amount) - Number(dss.total_amount)) > 0.01) differences.push("Total amount differs");
    if (ims.transaction_date !== dss.transaction_date) differences.push("Transaction date differs");
    return differences.length
      ? { validation_status: "mismatched", validation_note: differences.join("; "), dss_transaction_id: dss.external_transaction_id }
      : { validation_status: "matched", validation_note: "All compared fields match.", dss_transaction_id: dss.external_transaction_id };
  }

  function enforceBranchScope(rows) {
    if (state.role === "owner") return rows;
    if (!state.branch) {
      throw new Error("Your account has no assigned branch. Ask the Business Owner to assign your branch before importing IMS records.");
    }
    const allowed = rows.filter((row) => row.branch.toLowerCase() === state.branch.toLowerCase());
    if (allowed.length !== rows.length) {
      throw new Error(`Your account is assigned to ${state.branch}. The CSV contains records from other branches. Import only your assigned branch.`);
    }
    return allowed;
  }

  function referenceKey(row) {
    return `${String(row.external_transaction_id || "").trim().toLowerCase()}|${String(row.branch || "").trim().toLowerCase()}`;
  }

  function referenceMap() {
    return new Map((state.referenceRows || []).map((row) => [referenceKey(row), row]));
  }

  async function saveRunAndRecords(run, records) {
    if (!state.remote) {
      state.runs.unshift(run);
      state.records = [...records, ...state.records];
      writeLocal({ runs: state.runs, records: state.records, referenceRows: state.referenceRows });
      return;
    }

    const insertedRun = await supabaseRequest("ims_sync_runs", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: [run]
    });
    const runRow = Array.isArray(insertedRun) ? insertedRun[0] : insertedRun;
    if (!runRow?.id) throw new Error("The sync batch was not saved. Check the IMS module SQL migration.");

    const rows = records.map((record) => ({
      ...record,
      sync_run_id: runRow.id,
      raw_record: record.raw_record || {}
    }));
    if (rows.length) {
      await supabaseRequest("ims_transaction_records", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: rows
      });
    }
    await loadRemote();
  }

  async function syncCSV(file) {
    if (!file) return;
    const raw = parseCSV(await file.text());
    const normalized = enforceBranchScope(normalizeRows(raw));
    const refs = referenceMap();
    const now = new Date().toISOString();
    const runCode = `IMS-${Date.now().toString().slice(-8)}`;

    const records = normalized.map((row) => {
      const reference = refs.get(referenceKey(row));
      const validation = reference ? compareRecord(row, reference) : {
        validation_status: "pending",
        validation_note: "Waiting for the DSS reference CSV."
      };
      return {
        ...row,
        id: state.remote ? undefined : `local-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        validation_status: validation.validation_status,
        validation_note: validation.validation_note,
        dss_transaction_id: validation.dss_transaction_id || null,
        validated_by: "",
        validated_at: null
      };
    });

    const matched = records.filter((r) => r.validation_status === "matched").length;
    const mismatched = records.filter((r) => r.validation_status === "mismatched").length;
    const pending = records.filter((r) => r.validation_status === "pending").length;
    const run = {
      sync_code: runCode,
      source_name: file.name || "IMS CSV Import",
      source_type: "CSV",
      started_at: now,
      completed_at: now,
      records_received: records.length,
      records_matched: matched,
      records_mismatched: mismatched,
      records_pending: pending,
      status: records.length ? (mismatched ? "warning" : "success") : "failed",
      message: "CSV import completed.",
      scope_branch: state.role === "owner" ? null : state.branch || null,
      created_by: state.user?.id || null
    };

    await saveRunAndRecords(run, records);
    render();
    showToast(`${records.length} IMS record(s) imported successfully.`);
  }

  async function importReference(file) {
    if (!file) return;
    const raw = parseCSV(await file.text());
    const referenceRows = enforceBranchScope(normalizeRows(raw));
    state.referenceRows = referenceRows;
    writeReferenceCache(referenceRows);

    const map = referenceMap();
    const updates = [];
    state.records = state.records.map((record) => {
      const reference = map.get(referenceKey(record));
      const validation = compareRecord(record, reference);
      const updated = { ...record, ...validation };
      updates.push(updated);
      return updated;
    });

    if (state.remote) {
      for (const row of updates) {
        await supabaseRequest("ims_transaction_records", {
          method: "PATCH",
          query: `?id=eq.${encodeURIComponent(row.id)}`,
          headers: { Prefer: "return=minimal" },
          body: {
            validation_status: row.validation_status,
            validation_note: row.validation_note,
            dss_transaction_id: row.dss_transaction_id || null
          }
        });
      }
      await updateRunCounts();
      await loadRemote();
    } else {
      writeLocal({ runs: state.runs, records: state.records, referenceRows: state.referenceRows });
      await updateRunCounts();
    }
    render();
    showToast("DSS reference imported. Transaction validation has been updated.");
  }

  async function updateRunCounts() {
    for (const run of state.runs) {
      const rows = state.records.filter((r) => r.sync_run_id === run.id);
      if (!rows.length) continue;
      const counts = {
        records_matched: rows.filter((r) => r.validation_status === "matched").length,
        records_mismatched: rows.filter((r) => r.validation_status === "mismatched").length,
        records_pending: rows.filter((r) => r.validation_status === "pending").length
      };
      Object.assign(run, counts);
      if (state.remote) {
        await supabaseRequest("ims_sync_runs", {
          method: "PATCH",
          query: `?id=eq.${encodeURIComponent(run.id)}`,
          headers: { Prefer: "return=minimal" },
          body: counts
        });
      }
    }
    if (!state.remote) writeLocal({ runs: state.runs, records: state.records, referenceRows: state.referenceRows });
  }

  async function markReviewed(id) {
    const userName = state.user?.name || state.user?.email || "Authorized User";
    const now = new Date().toISOString();
    if (String(id).startsWith("live:")) {
      const reviewed = loadLiveReviewed();
      reviewed[String(id)] = { validated_by: userName, validated_at: now };
      saveLiveReviewed(reviewed);
      if (window.Data && typeof window.Data.log === "function") {
        void window.Data.log("Reviewed live IMS validation record " + String(id).slice(5, 13));
      }
      render();
      showToast("Transaction marked as reviewed.");
      return;
    }
    const row = state.records.find((r) => String(r.id) === String(id));
    if (!row) return;
    const previous = {
      validation_status: row.validation_status,
      validated_by: row.validated_by,
      validated_at: row.validated_at
    };
    row.validation_status = "reviewed";
    row.validated_by = userName;
    row.validated_at = now;

    try {
      if (state.remote) {
        await supabaseRequest("ims_transaction_records", {
          method: "PATCH",
          query: `?id=eq.${encodeURIComponent(id)}`,
          headers: { Prefer: "return=minimal" },
          body: { validation_status: "reviewed", validated_by: userName, validated_at: now }
        });
      } else {
        writeLocal({ runs: state.runs, records: state.records, referenceRows: state.referenceRows });
      }
    } catch (error) {
      Object.assign(row, previous);
      throw error;
    }
    render();
    showToast("Transaction marked as reviewed.");
  }

  function exportCSV() {
    const rows = activeValidationRecords();
    if (!rows.length) {
      showToast("There are no transaction records to export.", "warning");
      return;
    }
    const headers = ["Transaction ID", "Branch", "Transaction Date", "Product", "Cylinder Size",
      "Quantity", "Total Amount", "Validation Status", "Validation Note", "Validated By", "Validated At"];
    const values = rows.map((r) => [
      r.external_transaction_id, r.branch, r.transaction_date, r.product_type, r.cylinder_size,
      r.quantity, r.total_amount ?? "", r.validation_status, r.validation_note, r.validated_by, r.validated_at
    ]);
    const csv = [headers, ...values].map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `apuya-ims-validation-${todayISO()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function refreshData() {
    if (state.loading) return;
    state.loading = true;
    [
      [$("imsSyncBody"), 5, "Loading synchronization history"],
      [$("imsLiveRecordsBody"), 4, "Loading live IMS records"],
      [$("imsTransactionBody"), 8, "Loading validation records"],
    ].forEach(([body, columns, message]) => Portal.beginTableLoad(body, columns, message));
    const checkButton = $("imsCheckFeedBtn");
    if (checkButton) {
      checkButton.disabled = true;
      checkButton.setAttribute("aria-busy", "true");
    }
    try {
      if (window.Data?.mode === "supabase") {
        const [moduleResult, liveResult] = await Promise.allSettled([loadRemote(), loadLiveRecords()]);
        if (moduleResult.status === "rejected") state.moduleReadError = moduleResult.reason;
        if (liveResult.status === "rejected") {
          state.liveRows = [];
          state.liveFeedAvailable = false;
          state.liveFeedError = liveResult.reason;
          state.liveHasEvents = false;
        }
        connectRealtime();
      }
      else {
        const local = readLocal();
        state.runs = local.runs;
        state.records = local.records;
        state.referenceRows = local.referenceRows || [];
      }
      render();
      if (window.Data?.mode !== "supabase") showToast("Offline demo records refreshed.");
      else if (state.liveFeedAvailable && state.liveRows.length) showToast(`DSS mirror rechecked · ${state.liveRows.length.toLocaleString("en-PH")} visible record(s). This does not start a source sync.`);
      else if (state.liveFeedAvailable) showToast("DSS mirror is reachable; waiting for IMS source events.");
      else showToast("Could not read the DSS mirror. Check your connection and try again.", "error");
    } catch (error) {
      console.warn("[APUYA IMS] Refresh could not complete:", error);
      state.liveFeedAvailable = false;
      state.liveFeedError = error;
      state.liveHasEvents = false;
      render();
      showToast("Could not refresh live IMS data. Check your connection and try again.", "error");
    } finally {
      state.loading = false;
      if (checkButton) {
        checkButton.disabled = false;
        checkButton.removeAttribute("aria-busy");
      }
    }
  }

  const IMS_EXPAND_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" /></svg>';
  const IMS_EXIT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5" /></svg>';

  function initImsFullscreenToggles() {
    const entries = [
      {
        card: $("imsSyncCard"),
        button: $("imsSyncFullscreenBtn"),
        openLabel: "Open synchronization history in full screen",
        exitLabel: "Exit synchronization history full screen",
      },
      {
        card: $("imsLiveCard"),
        button: $("imsLiveFullscreenBtn"),
        openLabel: "Open live IMS operations in full screen",
        exitLabel: "Exit live IMS operations full screen",
      },
      {
        card: $("imsValidationCard"),
        button: $("imsValidationFullscreenBtn"),
        openLabel: "Open transaction validation in full screen",
        exitLabel: "Exit transaction validation full screen",
      },
    ].filter((entry) => entry.card && entry.button);

    if (!entries.length) return [];

    const syncBodyLock = () => {
      if (!document.body) return;
      const anyOpen = entries.some((entry) => entry.card.classList.contains("is-fullscreen"));
      document.body.classList.toggle("ims-fullscreen-open", anyOpen);
    };

    const handles = entries.map((entry) => {
      const { card, button, openLabel, exitLabel } = entry;
      const isFullscreen = () => document.fullscreenElement === card || card.classList.contains("is-fullscreen");

      const sync = () => {
        if (document.fullscreenElement === card && card.classList.contains("is-fullscreen")) {
          card.classList.remove("is-fullscreen");
        }
        const active = isFullscreen();
        const label = active ? "Exit full screen" : "View full screen";
        button.innerHTML = active ? IMS_EXIT_ICON : IMS_EXPAND_ICON;
        button.removeAttribute("title");
        button.dataset.tooltip = label;
        button.setAttribute("aria-label", active ? exitLabel : openLabel);
        button.setAttribute("aria-pressed", String(active));
        syncBodyLock();
      };

      const handleClick = async () => {
        if (document.fullscreenElement === card && typeof document.exitFullscreen === "function") {
          try {
            await document.exitFullscreen();
          } catch (error) {
            console.error("[APUYA IMS] Could not exit full screen:", error);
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
            // Fall back to viewport-fixed full screen when native fullscreen is blocked.
          }
        }

        card.classList.add("is-fullscreen");
        sync();
      };

      button.addEventListener("click", handleClick);
      sync();
      return { card, button, sync, handleClick };
    });

    const onFullscreenChange = () => handles.forEach((h) => h.sync());
    const onKeydown = (event) => {
      if (event.key !== "Escape") return;
      handles.forEach((h) => {
        if (h.card.classList.contains("is-fullscreen")) {
          h.card.classList.remove("is-fullscreen");
          h.sync();
        }
      });
    };

    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("keydown", onKeydown);
    window.addEventListener("pagehide", () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("keydown", onKeydown);
      if (document.body) document.body.classList.remove("ims-fullscreen-open");
    }, { once: true });

    return handles;
  }

  function bindEvents() {
    $("imsCheckFeedBtn").addEventListener("click", refreshData);
    $("imsImportCsvBtn").addEventListener("click", () => $("imsCsvInput").click());
    const chooseDssFile = () => $("dssCsvInput").click();
    $("imsImportDssBtn").addEventListener("click", chooseDssFile);
    $("imsImportDssHelpBtn").addEventListener("click", chooseDssFile);
    $("imsCsvInput").addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      try { await syncCSV(file); } catch (error) { showToast(error.message, "error"); }
    });
    $("dssCsvInput").addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      try { await importReference(file); } catch (error) { showToast(error.message, "error"); }
    });
    $("imsValidationFilter").addEventListener("change", render);
    $("imsBranchFilter")?.addEventListener("change", () => {
      const branchControl = $("apuyaBranch");
      const catalog = window.ApuyaImsCatalog;
      const selectedKey = $("imsBranchFilter")?.value || "";
      state.filterBranch = selectedKey;
      if (branchControl && !branchControl.disabled) {
        const label = selectedKey && catalog ? catalog.branchLabel(selectedKey) : "";
        const hasOpt = Array.from(branchControl.options || []).some((opt) => opt.value === label);
        branchControl.value = hasOpt ? label : "";
      }
      applyPageFilters();
    });
    $("pageSearch").addEventListener("input", applyPageFilters);
    $("dateRange").addEventListener("change", () => {
      const val = $("dateRange").value || "";
      if (val === "custom" || val === "custom-applied") return;
      state.customDateBounds = null;
      state.filterDate = val;
      applyPageFilters();
    });
    document.addEventListener("daterange:change", (event) => {
      if (event.detail?.start && event.detail?.end) {
        const start = new Date(event.detail.start);
        const end = new Date(event.detail.end);
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);
        state.customDateBounds = { start, end };
        state.filterDate = "";
      } else {
        state.customDateBounds = null;
      }
      applyPageFilters();
    });
    const onFiltersApplied = (event) => {
      const detail = event.detail || {};
      if (detail.source === "panel-apply" || detail.source === "panel-reset" || detail.branch !== undefined) {
        state.filterBranch = String(detail.branch || "").trim();
        const branchSelect = $("imsBranchFilter");
        const catalog = window.ApuyaImsCatalog;
        if (branchSelect) {
          const targetKey = detail.branch && catalog ? catalog.branchKey(detail.branch) : "";
          const hasOpt = Array.from(branchSelect.options || []).some((opt) => opt.value === targetKey);
          branchSelect.value = hasOpt ? targetKey : "";
        }
      }
      if (detail.source === "panel-apply" || detail.source === "panel-reset") {
        state.filterDate = String(detail.date || "").trim();
        if ($("dateRange")?.value !== "custom-applied") {
          state.customDateBounds = null;
        }
      }
      applyPageFilters();
    };
    document.addEventListener("apuya:filters-applied", onFiltersApplied);

    $("imsExportBtn").addEventListener("click", exportCSV);
    $("imsTransactionBody").addEventListener("click", async (event) => {
      const button = event.target.closest("[data-review]");
      if (!button) return;
      button.disabled = true;
      try { await markReviewed(button.dataset.review); }
      catch (error) { button.disabled = false; showToast(error.message, "error"); }
    });
    $("imsConnectionInfoBtn").addEventListener("click", () => {
      $("imsConnectionModal").hidden = false;
    });
    $("imsModalClose").addEventListener("click", () => { $("imsConnectionModal").hidden = true; });
    $("imsModalCloseBottom").addEventListener("click", () => { $("imsConnectionModal").hidden = true; });
    $("imsConnectionModal").addEventListener("click", (event) => {
      if (event.target === $("imsConnectionModal")) $("imsConnectionModal").hidden = true;
    });
    const onModalEscape = (event) => {
      const modal = $("imsConnectionModal");
      if (event.key === "Escape" && modal && !modal.hidden) modal.hidden = true;
    };
    document.addEventListener("keydown", onModalEscape);

    const onVisibility = () => {
      if (!document.hidden && window.Data?.mode === "supabase") {
        void reloadMonitorData().catch((error) => console.warn("[APUYA IMS] Visibility refresh failed:", error));
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("apuya:ims-refresh", refreshData);
    window.addEventListener("pagehide", () => {
      cleanupRealtime();
      document.removeEventListener("apuya:filters-applied", onFiltersApplied);
      document.removeEventListener("keydown", onModalEscape);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("apuya:ims-refresh", refreshData);
    }, { once: true });
  }

  async function init() {
    initImsFullscreenToggles();
    try {
      await (window.Data?.ready || Promise.resolve());
      await loadData();
      if (window.Data?.mode === "supabase") connectRealtime();
      bindEvents();
      render();
    } catch (error) {
      console.error("[APUYA IMS] Initialization failed:", error);
      setModeNote("is-error", error.message || "Unable to load IMS module data.");
      [[$("imsSyncBody"), 5], [$("imsLiveRecordsBody"), 4], [$("imsTransactionBody"), 8]].forEach(([body, columns]) => {
        Portal.beginTableLoad(body, columns, "Loading IMS data")
          .fail("IMS data could not load.", () => { void refreshData(); });
      });
    }
  }

  window.ApuyaImsIntegration = {
    localDateKey,
    parseFilterDate,
    dateRangeBounds,
    buildLiveValidationRecords,
    initImsFullscreenToggles,
    _setFilterDate: (val) => { state.filterDate = val; },
    _setCustomDateBounds: (val) => { state.customDateBounds = val; },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
