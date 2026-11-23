/* =========================================================
   APUYA DSS — IMS INTEGRATION & VALIDATION
   CSV-based exchange bridge + sync monitoring + validation.
   Live automatic IMS API sync is intentionally not simulated.
   ========================================================= */
(() => {
  "use strict";

  const STORAGE_KEY = "apuya.ims.integration.v1";
  const REFERENCE_STORAGE_KEY = "apuya.ims.reference-cache.v1";
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);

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

  const state = {
    runs: [],
    records: [],
    referenceRows: [],
    remote: false,
    remoteUnavailable: false,
    loading: false,
    user: null,
    branch: "",
    role: "owner"
  };

  function demoState() {
    const received = [1240, 874, 1060, 0, 1195, 180, 160, 80, 31];
    const sources = ["IMS Inventory", "IMS Sales", "IMS Inventory", "IMS Sales", "IMS Inventory",
      "IMS Sales", "IMS Inventory", "IMS Sales", "IMS Inventory"];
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
    const [runs, records] = await Promise.all([
      supabaseRequest("ims_sync_runs", { query: "?select=*&order=started_at.desc&limit=50" }),
      supabaseRequest("ims_transaction_records", { query: "?select=*&order=transaction_date.desc&limit=1000" })
    ]);
    state.runs = Array.isArray(runs) ? runs : [];
    state.records = Array.isArray(records) ? records : [];
    state.remote = true;
    state.remoteUnavailable = false;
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
      try {
        await loadRemote();
        return;
      } catch (error) {
        // Never downgrade an explicit authentication/permission failure to local data.
        if (error.status === 401 || error.status === 403) throw error;
        console.warn("[APUYA IMS] Supabase module tables are not ready; using local demo storage.", error);
        state.remoteUnavailable = true;
      }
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

  function render() {
    const runs = [...state.runs].sort((a, b) => new Date(b.started_at) - new Date(a.started_at));
    const records = [...state.records].sort((a, b) => new Date(b.transaction_date) - new Date(a.transaction_date));
    const totalReceived = runs.reduce((sum, run) => sum + Number(run.records_received || 0), 0);
    const successfulRuns = runs.filter((run) => run.status === "success" || run.status === "warning").length;
    const rate = runs.length ? Math.round((successfulRuns / runs.length) * 100) : 0;
    const todayRuns = runs.filter((run) => String(run.started_at || "").slice(0, 10) === todayISO());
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
    $("imsDiscrepancyBadge").textContent = `${mismatches} Discrepancy${mismatches === 1 ? "" : "ies"}`;

    const mode = $("imsModeNote");
    if (state.remote) {
      mode.className = "ims-mode-note is-connected";
      mode.textContent = "DSS storage is connected. The external IMS API is not configured; data exchange currently uses CSV import.";
    } else if (state.remoteUnavailable) {
      mode.className = "ims-mode-note is-demo";
      mode.textContent = "Module database tables are not installed yet. Demo data is stored in this browser until the SQL setup is completed.";
    } else {
      mode.className = "ims-mode-note is-demo";
      mode.textContent = "Offline demo mode · imported records are saved in this browser only.";
    }

    $("imsSyncBody").innerHTML = runs.slice(0, 5).map((run) => `
      <tr data-filter-item data-date="${esc(run.started_at || "")}" data-branch="${esc(run.scope_branch || "")}">
        <td><strong>${esc(run.sync_code || String(run.id || "").slice(0, 8))}</strong></td>
        <td>${esc(run.source_name || "IMS")}</td>
        <td>${esc(formatTime(run.started_at))}</td>
        <td>${Number(run.records_received || 0).toLocaleString("en-PH")}</td>
        <td><span class="ims-status ${esc(run.status)}">${esc(statusLabel(run.status))}</span></td>
      </tr>`).join("") || `<tr><td colspan="5" class="ims-empty">No synchronization records yet. Import an IMS CSV to begin.</td></tr>`;

    const filter = $("imsValidationFilter").value;
    const visibleRecords = records.filter((record) => !filter || record.validation_status === filter);
    $("imsTransactionBody").innerHTML = visibleRecords.map((record) => {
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
    }).join("") || `<tr><td colspan="8" class="ims-empty">No transaction records match this filter.</td></tr>`;

    $("imsNoValidation").hidden = visibleRecords.length > 0;
    $("imsLastSyncStatus").textContent = latest ? statusLabel(latest.status) : "Awaiting first import";
    $("imsConnectionState").textContent = "API not configured";
    $("imsConnectionState").className = "ims-connection-pill is-pending";
    $("imsRefreshStamp").textContent = latest ? `Updated ${formatTime(latest.started_at)}` : "No imported data";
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
    const rows = state.records;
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
    try {
      if (state.remote) await loadRemote();
      else {
        const local = readLocal();
        state.runs = local.runs;
        state.records = local.records;
        state.referenceRows = local.referenceRows || [];
      }
      render();
      showToast("IMS module records refreshed.");
    } catch (error) {
      showToast(error.message, "error");
    }
  }

  function bindEvents() {
    $("imsSyncNowBtn").addEventListener("click", () => $("imsCsvInput").click());
    $("imsImportDssBtn").addEventListener("click", () => $("dssCsvInput").click());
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
    $("imsConnectionModal").addEventListener("click", (event) => {
      if (event.target === $("imsConnectionModal")) $("imsConnectionModal").hidden = true;
    });
    $("imsLocalRefreshBtn").addEventListener("click", refreshData);
    window.addEventListener("apuya:ims-refresh", refreshData);
  }

  async function init() {
    try {
      await (window.Data?.ready || Promise.resolve());
      await loadData();
      bindEvents();
      render();
    } catch (error) {
      console.error("[APUYA IMS] Initialization failed:", error);
      const note = $("imsModeNote");
      note.className = "ims-mode-note is-error";
      note.textContent = error.message || "Unable to load IMS module data.";
      showToast("IMS module could not load. Please refresh or contact the administrator.", "error");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
