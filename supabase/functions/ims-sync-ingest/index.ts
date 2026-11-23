import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-ims-bridge-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const allowedTables = new Set(["inventory_entries", "tank_transactions", "daily_reports"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function constantTimeEqual(left: string, right: string) {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a[i] ^ b[i];
  return difference === 0;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const bridgeSecret = Deno.env.get("IMS_BRIDGE_SECRET") || "";
  const presentedSecret = request.headers.get("x-ims-bridge-secret") || "";
  if (!bridgeSecret || !constantTimeEqual(bridgeSecret, presentedSecret)) {
    return json({ error: "Unauthorized" }, 401);
  }

  const projectUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const sourceAckUrl = Deno.env.get("IMS_SOURCE_ACK_URL") || "";
  if (!projectUrl || !serviceKey || !sourceAckUrl) {
    console.error("The IMS bridge function is missing server-side configuration.");
    return json({ error: "Integration is not configured" }, 503);
  }

  let event: Record<string, unknown>;
  try {
    event = await request.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const eventId = String(event.event_id || "");
  const sourceTable = String(event.table_name || "");
  const operation = String(event.operation || "").toUpperCase();
  const sourceRecordId = String(event.source_record_id || "");
  const branch = String(event.branch || "").trim();
  const sourceEventAt = String(event.source_event_at || "");
  const record = event.record && typeof event.record === "object" && !Array.isArray(event.record)
    ? event.record as Record<string, unknown>
    : null;

  if (!uuidPattern.test(eventId) || !uuidPattern.test(sourceRecordId)) return json({ error: "Invalid event or record identifier" }, 400);
  if (!allowedTables.has(sourceTable) || !["INSERT", "UPDATE", "DELETE"].includes(operation)) return json({ error: "Unsupported source event" }, 400);
  if (!record || String(record.id || "") !== sourceRecordId) return json({ error: "Record snapshot does not match its source identifier" }, 400);
  if (!branch || String(record.branch_name || "").trim().toLowerCase() !== branch.toLowerCase()) return json({ error: "Record branch is invalid" }, 400);
  if (!Number.isFinite(Date.parse(sourceEventAt))) return json({ error: "Invalid source timestamp" }, 400);

  const client = createClient(projectUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const isDeleted = operation === "DELETE";
  const { error: mirrorError } = await client.rpc("apply_ims_live_event", {
    p_source_table: sourceTable,
    p_source_record_id: sourceRecordId,
    p_event_id: eventId,
    p_source_event_at: sourceEventAt,
    p_branch: branch,
    p_record_data: record,
    p_is_deleted: isDeleted,
  });
  if (mirrorError) {
    console.error("IMS event could not be applied to the DSS mirror:", mirrorError.message);
    return json({ error: "Could not save the IMS update" }, 500);
  }

  const tableLabels: Record<string, string> = {
    inventory_entries: "Inventory entry",
    tank_transactions: "Tank movement",
    daily_reports: "Daily report",
  };
  const { error: runError } = await client.from("ims_sync_runs").upsert({
    sync_code: `API-${eventId}`,
    source_name: tableLabels[sourceTable],
    source_type: "API",
    started_at: sourceEventAt,
    completed_at: new Date().toISOString(),
    records_received: 1,
    records_matched: 0,
    records_mismatched: 0,
    records_pending: 0,
    status: isDeleted ? "warning" : "success",
    message: `${tableLabels[sourceTable]} ${operation.toLowerCase()} synchronized`,
    scope_branch: branch,
    created_by: null,
  }, { onConflict: "sync_code" });
  if (runError) {
    console.error("IMS sync event was mirrored but its monitor row could not be saved:", runError.message);
    return json({ error: "IMS data synced, but sync history could not be updated" }, 500);
  }

  try {
    const ack = await fetch(sourceAckUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ims-bridge-secret": bridgeSecret },
      body: JSON.stringify({ event_id: eventId }),
    });
    if (!ack.ok) console.warn("IMS event mirrored; source acknowledgement will retry later.");
  } catch (error) {
    console.warn("IMS event mirrored; source acknowledgement request failed.", error);
  }

  return json({ ok: true, event_id: eventId, table: sourceTable, branch });
});
