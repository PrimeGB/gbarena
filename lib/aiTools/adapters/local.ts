import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolContext, ToolDefinition } from "../types";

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
      name: "local_create_task",
      description:
        "Create a development task for the private local agent (runs on the Founder's PC). Provide a clear description, requirements, priority and permission scope. The local agent does the coding; the cloud never sees source code.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: {
        required: ["description"],
        optional: ["requirements", "priority", "scope", "approval"],
        types: { description: "string", requirements: "string[]", priority: "string", scope: "string", approval: "string" },
      },
      handler: async (ctx, args) => {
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
        let query = admin.from("ai_dev_tasks").select("task_id, description, priority, status, result_summary, created_at").order("created_at", { ascending: false }).limit(limit);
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
          .select("task_id, description, priority, scope, approval, status, result_summary, error, created_at, updated_at")
          .eq("task_id", String(args.task_id))
          .maybeSingle();
        if (error) throw new Error("Failed to read the local task.");
        if (!data) throw new Error("Task not found.");
        return data;
      },
    },
  ];
}