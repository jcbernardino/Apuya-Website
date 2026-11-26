import { createClient } from "npm:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};
const imsEndpoint = "https://gpwawyibgewysztdrnst.supabase.co/functions/v1/ims-manual-sync";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const authHeader = request.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ error: "Sign in to DSS first." }, 401);
  try {
    const body = await request.json();
    if (!body || !["status", "start"].includes(body.action)) return json({ error: "Invalid sync request." }, 400);

    const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError || !user) return json({ error: "Sign in to DSS first." }, 401);
    const [access, owner, profile] = await Promise.all([
      client.rpc("has_permission", { f: "ims_sync" }),
      client.rpc("is_owner"),
      client.from("profiles").select("branch").eq("id", user.id).maybeSingle(),
    ]);
    if (access.error || owner.error || profile.error) throw new Error("DSS sync permission check failed.");
    const branch = profile.data?.branch?.trim();
    if (!profile.data || !access.data || (!owner.data && !branch)) {
      return json({ error: "Your account does not have permission to sync IMS records." }, 403);
    }

    const secret = Deno.env.get("IMS_BRIDGE_SECRET");
    if (!secret) throw new Error("DSS sync is missing the bridge configuration.");
    const result = await fetch(imsEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ims-bridge-secret": secret },
      body: JSON.stringify({
        action: body.action,
        requestId: body.requestId,
        reviewedThrough: body.reviewedThrough,
        actor: user.id,
        branch: owner.data ? null : branch,
      }),
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    return json(await result.json(), result.status);
  } catch (error) {
    console.error("DSS could not contact IMS sync:", error);
    return json({ error: "Could not reach the IMS sync service. Try again shortly." }, 503);
  }
});
