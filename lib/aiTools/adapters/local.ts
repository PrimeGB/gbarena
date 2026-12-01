import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolContext, ToolDefinition } from "../types";
import { nextVersion } from "../../localAgentVersion";

/*
  Cloud <-> local coordination tools (CLOUD side).

  These exchange only narrow task records with the private local agent:
  task id, description, requirements, priority, permission scope and approval.
  No repository source, file contents, diffs or secrets are stored here or sent to
  the model. The local agent polls the cloud endpoint, executes locally and posts
  back a status summary only.
*/

function requireAdmin(ctx: ToolContext): SupabaseClient {
  if (!ctx.admin) throw new Error("Task coordination backend unavailable.");
  return ctx.admin;
}

const PRIORITIES = new Set(["low", "normal", "high", "urgent"]);
const APPROVALS = new Set(["auto", "commit", "manual"]);

export function localTools(): ToolDefinition[] {
  return [
    {
      name: "local_agent_status",
      description: "Check actual private research-worker heartbeats, online status and its read-only autonomy profile. An online worker does not imply coding or deployment permission.",
      risk: "read",
      approval: "none",
      permission: "founder",
      args: {},
      handler: async (ctx) => {
        const { data, error } = await requireAdmin(ctx).from("ai_local_agent_workers")
          .select("worker_id, profile, state, heartbeat_at").order("heartbeat_at", { ascending: false }).limit(5);
        if (error) throw new Error("Worker status unavailable. Apply the continuous research worker migration.");
        return { workers: (data ?? []).map(row => ({ ...row,
          online: row.state !== "offline" && Date.now() - new Date(row.heartbeat_at).getTime() < 120000,
        })), autonomousChanges: false, dailyResearchLimit: 3 };
      },
    },
    {
      name: "local_create_task",
      description:
        "Create a development task for the private local agent (runs on the Founder's PC). Provide a clear description, requirements, priority and permission scope. The local agent does the coding; the cloud never sees source code.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: {
        required: ["description"],
        optional: ["requirements", "priority", "scope", "approval", "plan"],
        types: { description: "string", requirements: "string[]", priority: "string", scope: "string", approval: "string", plan: "string" },
      },
      handler: async (ctx, args) => {
        if (typeof ctx.env.LOCAL_AGENT_TOKEN !== "string" || !ctx.env.LOCAL_AGENT_TOKEN.trim()) {
          throw new Error("The private local coding agent is not configured. Connect it before creating development tasks.");
        }
        const admin = requireAdmin(ctx);
        const description = String(args.description).trim().slice(0, 4000);
        if (!description) throw new Error("A task description is required.");
        const priority = PRIORITIES.has(String(args.priority)) ? String(args.priority) : "normal";
        // Advisory request only. The local agent's own mode (AUTO default) and
        // authenticated Founder approvals are the sole authority; this field never
        // authorizes a file change, commit, push or deploy.
        const approval = APPROVALS.has(String(args.approval)) ? String(args.approval) : "auto";
        const requirements = Array.isArray(args.requirements) ? (args.requirements as string[]).slice(0, 30) : [];
        const scope = typeof args.scope === "string" ? args.scope.trim().slice(0, 2000) : "read, edit, branch, checks, commit-to-dev";
        const plan = typeof args.plan === "string" ? args.plan.trim().slice(0, 8000) : null;
        const taskId = `local-${crypto.randomUUID().slice(0, 8)}`;
        const { data, error } = await admin
          .from("ai_dev_tasks")
          .insert({
            task_id: taskId,
            description,
            requirements,
            priority,
            scope,
            approval,
            plan,
            status: "pending",
            created_by: ctx.identity.userId,
          })
          .select("task_id, status")
          .single();
        if (error || !data) throw new Error("Failed to create the local task.");
        return { taskId: data.task_id, status: data.status, priority, approval };
      },
    },
    {
      name: "local_list_tasks",
      description: "List development tasks sent to the local agent and their current status.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { optional: ["status", "limit"], types: { status: "string", limit: "number" } },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const limit = Math.min(50, Math.max(1, Number(args.limit) || 10));
        let query = admin.from("ai_dev_tasks").select("task_id, description, priority, status, result_summary, specialist_findings, created_at").order("created_at", { ascending: false }).limit(limit);
        if (typeof args.status === "string" && args.status.trim()) query = query.eq("status", args.status.trim());
        const { data, error } = await query;
        if (error) throw new Error("Failed to list local tasks.");
        return { tasks: data ?? [] };
      },
    },
    {
      name: "local_task_status",
      description: "Get one local task's status and result summary (no source code).",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["task_id"], types: { task_id: "string" } },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const { data, error } = await admin
          .from("ai_dev_tasks")
          .select("task_id, description, priority, scope, approval, status, plan, specialist_findings, completed_steps, outstanding_steps, recovery_count, checkpoint_count, version, last_checkpoint_at, result_summary, error, created_at, updated_at")
          .eq("task_id", String(args.task_id))
          .maybeSingle();
        if (error) throw new Error("Failed to read the local task.");
        if (!data) throw new Error("Task not found.");
        return data;
      },
    },
    {
      name: "local_task_checkpoint",
      description:
        "Save the cloud-side plan, specialist findings and progress for a local task so interrupted work can be resumed. Use after planning or when the local agent reports partial progress. No source code is stored.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: {
        required: ["task_id"],
        optional: ["plan", "findings", "completed", "outstanding", "owner", "version"],
        types: { task_id: "string", plan: "string", findings: "string[]", completed: "string[]", outstanding: "string[]", owner: "string", version: "number" },
      },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const taskId = String(args.task_id).slice(0, 64);
        if (!taskId) throw new Error("task_id is required.");
        const plan = typeof args.plan === "string" ? args.plan.trim().slice(0, 8000) : undefined;
        const findings = Array.isArray(args.findings)
          ? (args.findings as string[]).slice(0, 30).map((item) => String(item).slice(0, 2000))
          : undefined;
        const completed = Array.isArray(args.completed)
          ? (args.completed as string[]).slice(0, 200).map((item) => String(item).slice(0, 500))
          : undefined;
        const outstanding = Array.isArray(args.outstanding)
          ? (args.outstanding as string[]).slice(0, 200).map((item) => String(item).slice(0, 500))
          : undefined;
        const owner = typeof args.owner === "string" ? args.owner.trim().slice(0, 64) : null;
        const version = typeof args.version === "number" && Number.isSafeInteger(args.version) && args.version >= 1 ? args.version : null;
        if (!owner || version === null) throw new Error("An active worker owner and version are required.");
        const entry = { at: new Date().toISOString(), completed: completed ?? [], outstanding: outstanding ?? [] };
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const { data: current, error: readError } = await admin
            .from("ai_dev_tasks")
            .select("checkpoints, checkpoint_count, lease_owner, lease_expires_at, version, status")
            .eq("task_id", taskId)
            .maybeSingle();
          if (readError) throw new Error("Checkpoint read failed.");
          if (!current) throw new Error("Task not found.");
          if (current.status !== "running") throw new Error("Task is not running; checkpoints are closed.");
          const leaseActive =
            typeof current.lease_expires_at === "string" &&
            Boolean(current.lease_owner) &&
            new Date(current.lease_expires_at).getTime() > Date.now();
          if (!leaseActive) throw new Error("The worker lease has expired; acquire a new lease before checkpointing.");
          if (current.lease_owner !== owner) {
            throw new Error("Task is leased by the local worker; checkpoints must come from that worker.");
          }
          if (owner && current.lease_owner !== owner) throw new Error("Lease owner mismatch.");
          if (version !== null && current.version !== version) throw new Error("Task version mismatch.");
          const checkpoints = Array.isArray(current.checkpoints) ? (current.checkpoints as unknown[]) : [];
          const { data: updated, error } = await admin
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
            .eq("checkpoint_count", current.checkpoint_count ?? 0)
            .eq("version", current.version ?? 0)
            .eq("status", "running")
            .eq("lease_owner", owner)
            .gt("lease_expires_at", entry.at)
            .select("task_id")
            .maybeSingle();
          if (error) throw new Error("Checkpoint update failed.");
          if (updated) {
            return { taskId, checkpoint: entry, checkpointCount: (current.checkpoint_count ?? 0) + 1 };
          }
        }
        throw new Error("Checkpoint conflict; retry.");
      },
    },
    {
      name: "local_cancel_task",
      description: "Cancel a pending or active local task at its expected version. Completed tasks cannot be reopened.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: { required: ["task_id", "version"], types: { task_id: "string", version: "number" } },
      handler: async (ctx, args) => {
        const version = typeof args.version === "number" ? args.version : -1;
        const updatedVersion = nextVersion(version, version);
        if (updatedVersion === null) throw new Error("A valid expected task version is required.");
        const admin = requireAdmin(ctx);
        const { data, error } = await admin.from("ai_dev_tasks").update({
          status: "cancelled",
          version: updatedVersion,
          lease_owner: null,
          lease_expires_at: null,
          failure_reason: "Cancelled by Founder.",
          updated_at: new Date().toISOString(),
        }).eq("task_id", String(args.task_id))
          .eq("version", version)
          .in("status", ["pending", "claimed", "running"])
          .select("task_id, status, version").maybeSingle();
        if (error) throw new Error("Cancellation failed. Ensure the task cancellation migration is applied.");
        if (!data) throw new Error("Task is terminal or its version changed; cancellation was not applied.");
        return data;
      },
    },
  ];
}
