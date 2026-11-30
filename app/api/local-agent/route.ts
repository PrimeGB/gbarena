import { createClient } from "@supabase/supabase-js";

/*
  Local-agent coordination endpoint (CLOUD side).

  The private local agent authenticates with LOCAL_AGENT_TOKEN and exchanges only
  narrow task records: id, description, requirements, priority, permission scope,
  approval and status. No repository source, file contents, diffs or secrets cross
  this boundary. The local agent executes locally and posts back a summary only.
*/

export const dynamic = "force-dynamic";

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function authorized(request: Request): boolean {
  const expected = process.env.LOCAL_AGENT_TOKEN;
  if (!expected) return false;
  const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return false;
  if (token.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i += 1) diff |= token.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const client = admin();
  if (!client) return Response.json({ error: "Coordination backend unavailable." }, { status: 503 });
  const { data, error } = await client
    .from("ai_dev_tasks")
    .select("task_id, description, requirements, priority, scope, approval, status, created_at")
    .in("status", ["pending", "claimed"])
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) return Response.json({ error: "Failed to load tasks." }, { status: 500 });
  return Response.json({ tasks: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const client = admin();
  if (!client) return Response.json({ error: "Coordination backend unavailable." }, { status: 503 });

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(await request.text()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const taskId = typeof body.taskId === "string" ? body.taskId.slice(0, 64) : "";
  if (!taskId) return Response.json({ error: "taskId is required." }, { status: 400 });

  if (body.action === "claim") {
    const { data, error } = await client
      .from("ai_dev_tasks")
      .update({ status: "claimed", updated_at: new Date().toISOString() })
      .eq("task_id", taskId)
      .eq("status", "pending")
      .select("task_id, description, requirements, priority, scope, approval, status")
      .maybeSingle();
    if (error) return Response.json({ error: "Claim failed." }, { status: 500 });
    if (!data) return Response.json({ error: "Task not pending." }, { status: 409 });
    return Response.json({ task: data });
  }

  if (body.action === "result") {
    const status = body.status === "done" ? "done" : "failed";
    const summary = typeof body.summary === "string" ? body.summary.slice(0, 4000) : "";
    const errorText = typeof body.error === "string" ? body.error.slice(0, 2000) : null;
    const { error } = await client
      .from("ai_dev_tasks")
      .update({ status, result_summary: summary, error: errorText, updated_at: new Date().toISOString() })
      .eq("task_id", taskId);
    if (error) return Response.json({ error: "Result update failed." }, { status: 500 });
    return Response.json({ ok: true });
  }

  return Response.json({ error: "Unknown action." }, { status: 400 });
}