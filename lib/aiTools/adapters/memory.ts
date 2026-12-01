import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolContext, ToolDefinition } from "../types";

/*
  Persistent memory tools: knowledge base + project decisions. Uses the server-side
  service-role client (RLS-bypassing) but every tool is permission-gated by the
  registry first. Recall degrades to a text search when the RPC is unavailable
  (service role cannot pass the auth.uid() staff gate inside gb_ai_recall).
*/

function requireAdmin(ctx: ToolContext): SupabaseClient {
  if (!ctx.admin) throw new Error("Memory backend unavailable.");
  return ctx.admin;
}

function cleanTerm(value: unknown): string {
  return typeof value === "string" ? value.replace(/[^a-zA-Z0-9 ]/g, " ").trim().slice(0, 60) : "";
}

export function memoryTools(): ToolDefinition[] {
  return [
    {
      name: "memory_recall",
      description: "Search long-term project knowledge by keyword. Returns titles and content as data.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["query"], optional: ["limit"], types: { query: "string", limit: "number" } },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const query = String(args.query ?? "").slice(0, 200);
        const limit = Math.min(20, Math.max(1, Number(args.limit) || 6));
        try {
          const { data, error } = await admin.rpc("gb_ai_recall", { p_query: query, p_limit: limit });
          if (!error && Array.isArray(data)) return { source: "semantic", results: data };
        } catch {
          /* fall through to text search */
        }
        const term = cleanTerm(query);
        if (!term) return { source: "text", results: [] };
        const { data } = await admin
          .from("ai_knowledge")
          .select("id, category, title, content")
          .eq("is_active", true)
          .or(`title.ilike.%${term}%,content.ilike.%${term}%`)
          .limit(limit);
        return { source: "text", results: data ?? [] };
      },
    },
    {
      name: "memory_remember",
      description: "Save a durable project fact to the knowledge base (versioned, never hard-deleted).",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["category", "title", "content"],
        optional: ["source"],
        types: { category: "string", title: "string", content: "string", source: "string" },
      },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const title = String(args.title).trim().slice(0, 300);
        const content = String(args.content).trim().slice(0, 20000);
        if (!title || !content) throw new Error("Title and content are required.");
        const category = String(args.category).slice(0, 40);
        const { data: existing } = await admin
          .from("ai_knowledge")
          .select("id, version")
          .eq("category", category)
          .eq("title", title)
          .eq("is_active", true)
          .maybeSingle();
        if (existing) {
          const { error } = await admin
            .from("ai_knowledge")
            .update({
              content,
              source: typeof args.source === "string" ? args.source.slice(0, 200) : null,
              version: (existing.version ?? 1) + 1,
              updated_at: new Date().toISOString(),
            })
            .eq("id", existing.id);
          if (error) throw new Error("Failed to update knowledge.");
          return { saved: true, updated: true, id: existing.id, version: (existing.version ?? 1) + 1 };
        }
        const { data, error } = await admin
          .from("ai_knowledge")
          .insert({
            category,
            title,
            content,
            source: typeof args.source === "string" ? args.source.slice(0, 200) : null,
            created_by: ctx.identity.userId,
          })
          .select("id")
          .single();
        if (error || !data?.id) throw new Error("Failed to save knowledge.");
        return { saved: true, updated: false, id: data.id, version: 1 };
      },
    },
    {
      name: "memory_update",
      description: "Correct or supersede one stored knowledge entry without deleting history.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["id", "content"],
        optional: ["source"],
        types: { id: "string", content: "string", source: "string" },
      },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const id = String(args.id).slice(0, 64);
        const content = String(args.content).trim().slice(0, 20000);
        if (!content) throw new Error("Content is required.");
        const { data: current } = await admin
          .from("ai_knowledge")
          .select("id, version")
          .eq("id", id)
          .maybeSingle();
        if (!current) throw new Error("Knowledge entry not found.");
        const { error } = await admin
          .from("ai_knowledge")
          .update({
            content,
            source: typeof args.source === "string" ? args.source.slice(0, 200) : null,
            version: (current.version ?? 1) + 1,
            updated_at: new Date().toISOString(),
          })
          .eq("id", id);
        if (error) throw new Error("Failed to update knowledge.");
        return { updated: true, id, version: (current.version ?? 1) + 1 };
      },
    },
    {
      name: "memory_retire",
      description: "Mark a knowledge entry inactive when it is outdated. The row and history remain.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: { required: ["id"], types: { id: "string" } },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const { data, error } = await admin
          .from("ai_knowledge")
          .update({ is_active: false, updated_at: new Date().toISOString() })
          .eq("id", String(args.id))
          .select("id, is_active")
          .maybeSingle();
        if (error) throw new Error("Failed to retire knowledge.");
        if (!data) throw new Error("Knowledge entry not found.");
        return data;
      },
    },
    {
      name: "memory_list",
      description: "List recent stored knowledge entries for inspection and correction.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { optional: ["category", "limit"], types: { category: "string", limit: "number" } },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        let query = admin
          .from("ai_knowledge")
          .select("id, category, title, version, is_active, source, updated_at")
          .order("updated_at", { ascending: false })
          .limit(Math.min(50, Math.max(1, Number(args.limit) || 20)));
        if (typeof args.category === "string" && args.category.trim()) query = query.eq("category", args.category.trim());
        const { data, error } = await query;
        if (error) throw new Error("Failed to list knowledge.");
        return { entries: data ?? [] };
      },
    },
    {
      name: "memory_record_decision",
      description: "Record an architectural/project decision with rationale (Founder only).",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: {
        required: ["area", "decision"],
        optional: ["rationale"],
        types: { area: "string", decision: "string", rationale: "string" },
      },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const { data, error } = await admin
          .from("ai_project_decisions")
          .insert({
            area: String(args.area).slice(0, 80),
            decision: String(args.decision).slice(0, 4000),
            rationale: typeof args.rationale === "string" ? args.rationale.slice(0, 4000) : null,
            decided_by: ctx.identity.userId,
          })
          .select("id")
          .single();
        if (error || !data?.id) throw new Error("Failed to record decision.");
        return { recorded: true, id: data.id };
      },
    },
  ];
}