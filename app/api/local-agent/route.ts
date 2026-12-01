import { createClient } from "@supabase/supabase-js";
import { claimAllowed, nextVersion } from "@/lib/localAgentVersion";

/*
  Local-agent coordination endpoint (CLOUD side).

  The private local agent authenticates with LOCAL_AGENT_TOKEN and exchanges only
  narrow task records plus durable plan/checkpoint metadata. No repository source,
  file contents, diffs or secrets cross this boundary.

  Every worker (normal poll or recovery) owns a task through a versioned lease.
  Checkpoints, heartbeats and results must present the matching task id, lease
  owner, version and an unexpired lease.
*/

export const dynamic = "force-dynamic";

const configuredLease = Number(process.env.LOCAL_AGENT_LEASE_MS);
const LEASE_MS = Number.isFinite(configuredLease) && configuredLease >= 30000
  ? Math.min(configuredLease, 30 * 60 * 1000) : 10 * 60 * 1000;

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

const TASK_FIELDS =
  "task_id, description, requirements, priority, scope, approval, status, plan, specialist_findings, completed_steps, outstanding_steps, recovery_count, checkpoint_count, version, failure_reason, lease_owner, lease_expires_at, created_at, updated_at";

function withRecoveryDefaults(task: Record<string, unknown>) {
  return {
    ...task,
    plan: task.plan ?? null,
    specialist_findings: task.specialist_findings ?? [],
    completed_steps: task.completed_steps ?? [],
    outstanding_steps: task.outstanding_steps ?? [],
    checkpoints: task.checkpoints ?? [],
    recovery_count: task.recovery_count ?? 0,
    checkpoint_count: task.checkpoint_count ?? 0,
    version: task.version ?? 0,
    failure_reason: task.failure_reason ?? null,
    lease_owner: task.lease_owner ?? null,
    lease_expires_at: task.lease_expires_at ?? null,
  };
}

function leaseIsActive(task: Record<string, unknown>, now: number): boolean {
  return (
    typeof task.lease_expires_at === "string" &&
    Boolean(task.lease_owner) &&
    new Date(task.lease_expires_at).getTime() > now
  );
}

export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const client = admin();
  if (!client) return Response.json({ error: "Coordination backend unavailable." }, { status: 503 });
  const { data, error } = await client
    .from("ai_dev_tasks")
    .select(TASK_FIELDS)
    .in("status", ["pending", "claimed", "running"])
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) {
    return Response.json(
      { error: "Task storage unavailable. Apply migration 20261130010000_ai_dev_tasks before enabling recovery." },
      { status: 503 },
    );
  }
  return Response.json({ tasks: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const client = admin();
  if (!client) return Response.json({ error: "Coordination backend unavailable." }, { status: 503 });

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(await request.text());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return Response.json({ error: "A JSON object is required." }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const taskId = typeof body.taskId === "string" ? body.taskId.slice(0, 64) : "";
  if (!taskId) return Response.json({ error: "taskId is required." }, { status: 400 });
  const owner = typeof body.owner === "string" ? body.owner.trim().slice(0, 64) : "";
  const version = typeof body.version === "number" && Number.isSafeInteger(body.version) && body.version >= 0 ? body.version : null;

  if (body.action === "claim" || body.action === "lease") {
    if (!owner) return Response.json({ error: "owner is required." }, { status: 400 });
    const recover = body.action === "lease" || body.recover === true;
    const now = new Date();
    const expires = new Date(now.getTime() + LEASE_MS).toISOString();
    const { data: current, error: readError } = await client
      .from("ai_dev_tasks")
      .select(TASK_FIELDS)
      .eq("task_id", taskId)
      .maybeSingle();
    if (readError) {
      return Response.json(
        { error: "Task storage unavailable. Apply migration 20261130010000_ai_dev_tasks." },
        { status: 503 },
      );
    }
    if (!current) return Response.json({ error: "Task not found." }, { status: 404 });
    if (!claimAllowed(current.status, recover)) {
      return Response.json({ error: "Task is not claimable." }, { status: 409 });
    }
    const active = leaseIsActive(current as Record<string, unknown>, now.getTime());
    if (active && current.lease_owner === owner) {
      return Response.json({ task: withRecoveryDefaults(current as Record<string, unknown>) });
    }
    if (active && current.lease_owner !== owner) {
      return Response.json({ error: "Task is leased by another worker." }, { status: 409 });
    }
    const currentVersion = typeof current.version === "number" && Number.isFinite(current.version) ? current.version : 0;
    const claimedVersion = nextVersion(current.version, currentVersion);
    if (claimedVersion === null) return Response.json({ error: "Task changed during claim." }, { status: 409 });
    let update = client
      .from("ai_dev_tasks")
      .update({
        status: "running",
        lease_owner: owner,
        lease_expires_at: expires,
        version: claimedVersion,
        recovery_count: (current.recovery_count ?? 0) + (recover && current.status !== "pending" ? 1 : 0),
        updated_at: now.toISOString(),
      })
      .eq("task_id", taskId)
      .eq("version", current.version ?? 0)
      .eq("status", current.status);
    // Fence recovery against a heartbeat that renewed the expired lease after our read.
    update = current.lease_expires_at
      ? update.eq("lease_expires_at", current.lease_expires_at)
      : update.is("lease_expires_at", null);
    const { data, error } = await update.select(TASK_FIELDS).maybeSingle();
    if (error) return Response.json({ error: "Claim failed." }, { status: 500 });
    if (!data) return Response.json({ error: "Task changed during claim." }, { status: 409 });
    return Response.json({ task: data });
  }

  if (body.action === "heartbeat") {
    if (!owner || version === null) return Response.json({ error: "owner and version are required." }, { status: 400 });
    const now = new Date();
    const expires = new Date(now.getTime() + LEASE_MS).toISOString();
    const { data: current, error: readError } = await client
      .from("ai_dev_tasks")
      .select("status, lease_owner, lease_expires_at, version")
      .eq("task_id", taskId)
      .maybeSingle();
    if (readError) return Response.json({ error: "Lease storage unavailable." }, { status: 503 });
    if (!current) return Response.json({ error: "Task not found." }, { status: 404 });
    if (current.status !== "running" || current.lease_owner !== owner || current.version !== version || !leaseIsActive(current as Record<string, unknown>, now.getTime())) {
      return Response.json({ error: "Lease is not owned by this worker." }, { status: 409 });
    }
    const { data: updated, error } = await client
      .from("ai_dev_tasks")
      .update({ lease_expires_at: expires, updated_at: now.toISOString() })
      .eq("task_id", taskId)
      .eq("lease_owner", owner)
      .eq("version", version)
      .eq("status", "running")
      .gt("lease_expires_at", now.toISOString())
      .select("task_id")
      .maybeSingle();
    if (error) return Response.json({ error: "Heartbeat failed." }, { status: 500 });
    if (!updated) return Response.json({ error: "Lease changed during heartbeat." }, { status: 409 });
    return Response.json({ ok: true, lease_expires_at: expires });
  }

  if (body.action === "checkpoint" || body.action === "result") {
    if (!owner || version === null) return Response.json({ error: "owner and version are required." }, { status: 400 });
    const now = new Date();
    const { data: current, error: readError } = await client
      .from("ai_dev_tasks")
      .select("status, lease_owner, lease_expires_at, version, checkpoints, checkpoint_count")
      .eq("task_id", taskId)
      .maybeSingle();
    if (readError) return Response.json({ error: "Task storage unavailable." }, { status: 503 });
    if (!current) return Response.json({ error: "Task not found." }, { status: 404 });
    if (
      current.lease_owner !== owner ||
      current.version !== version ||
      current.status !== "running" ||
      !leaseIsActive(current as Record<string, unknown>, now.getTime())
    ) {
      return Response.json({ error: "Lease is not owned by this worker." }, { status: 409 });
    }

    if (body.action === "checkpoint") {
      const plan = typeof body.plan === "string" ? body.plan.slice(0, 8000) : undefined;
      const findings = Array.isArray(body.findings)
        ? (body.findings as unknown[]).slice(0, 30).map((item) => String(item).slice(0, 2000))
        : undefined;
      const completed = Array.isArray(body.completed)
        ? (body.completed as unknown[]).slice(0, 200).map((item) => String(item).slice(0, 500))
        : undefined;
      const outstanding = Array.isArray(body.outstanding)
        ? (body.outstanding as unknown[]).slice(0, 200).map((item) => String(item).slice(0, 500))
        : undefined;
      const entry = {
        at: now.toISOString(),
        completed: completed ?? [],
        outstanding: outstanding ?? [],
      };
      const checkpoints = Array.isArray(current.checkpoints) ? (current.checkpoints as unknown[]) : [];
      const { data: updated, error } = await client
        .from("ai_dev_tasks")
        .update({
          plan: plan ?? undefined,
          specialist_findings: findings ?? undefined,
          completed_steps: completed ?? undefined,
          outstanding_steps: outstanding ?? undefined,
          checkpoints: [...checkpoints, entry].slice(-100),
          checkpoint_count: (current.checkpoint_count ?? 0) + 1,
          last_checkpoint_at: entry.at,
          updated_at: entry.at,
        })
        .eq("task_id", taskId)
        .eq("lease_owner", owner)
        .eq("version", version)
        .eq("status", "running")
        .gt("lease_expires_at", now.toISOString())
        .eq("checkpoint_count", current.checkpoint_count ?? 0)
        .select("task_id")
        .maybeSingle();
      if (error) return Response.json({ error: "Checkpoint update failed." }, { status: 500 });
      if (!updated) return Response.json({ error: "Checkpoint conflict; retry." }, { status: 409 });
      return Response.json({ ok: true, checkpoint: entry });
    }

    if (body.status !== "done" && body.status !== "failed") {
      return Response.json({ error: "Result status must be done or failed." }, { status: 400 });
    }
    const status = body.status;
    const summary = typeof body.summary === "string" ? body.summary.slice(0, 4000) : "";
    const errorText = typeof body.error === "string" ? body.error.slice(0, 2000) : null;
    const failure = status === "failed" ? errorText ?? summary.slice(0, 2000) : null;
    const resultVersion = nextVersion(current.version, version);
    if (resultVersion === null) return Response.json({ error: "Result rejected: version changed." }, { status: 409 });
    const { data: updated, error } = await client
      .from("ai_dev_tasks")
      .update({
        status,
        result_summary: summary,
        error: errorText,
        failure_reason: failure,
        outstanding_steps: status === "failed" && Array.isArray(body.outstanding)
          ? (body.outstanding as unknown[]).slice(0, 200).map((item) => String(item).slice(0, 500))
          : undefined,
        lease_owner: null,
        lease_expires_at: null,
        version: resultVersion,
        updated_at: now.toISOString(),
      })
      .eq("task_id", taskId)
      .eq("lease_owner", owner)
      .eq("version", version)
      .eq("status", "running")
      .gt("lease_expires_at", now.toISOString())
      .select("task_id")
      .maybeSingle();
    if (error) {
      return Response.json(
        { error: "Result storage unavailable. Apply migration 20261130010000_ai_dev_tasks." },
        { status: 503 },
      );
    }
    if (!updated) return Response.json({ error: "Result rejected: lease changed." }, { status: 409 });
    return Response.json({ ok: true });
  }

  return Response.json({ error: "Unknown action." }, { status: 400 });
}