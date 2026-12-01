import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolContext, ToolDefinition } from "../types";
import { redactSecrets } from "../security";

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

const METADATA_PREFIX = "gb-ai:v1:";

function assertNoSecrets(value: string): void {
  if (redactSecrets(value) !== value || /(?:api[_-]?key|password|passwd|secret|token|credential)\s*[:=]\s*["']?\S+/i.test(value)) {
    throw new Error("Credentials cannot be stored in memory.");
  }
}

function encodeSource(source: unknown, verification: unknown): string {
  const citation = typeof source === "string" ? source.trim().slice(0, 1000) : "";
  const status = verification == null ? "assumed" : String(verification).toLowerCase();
  if (status !== "verified" && status !== "assumed") throw new Error("Verification must be verified or assumed.");
  if (status === "verified" && !citation) throw new Error("Verified knowledge requires a source.");
  assertNoSecrets(citation);
  return METADATA_PREFIX + JSON.stringify({ verification: status, source: citation || null });
}

function withMetadata(row: Record<string, unknown>): Record<string, unknown> {
  const raw = typeof row.source === "string" ? row.source : null;
  if (raw?.startsWith(METADATA_PREFIX)) {
    try {
      const metadata = JSON.parse(raw.slice(METADATA_PREFIX.length));
      if (metadata.verification === "verified" || metadata.verification === "assumed") {
        return { ...row, source: metadata.source ?? null, verification: metadata.verification };
      }
    } catch { /* Treat malformed metadata as legacy. */ }
  }
  return { ...row, source: raw, verification: "assumed" };
}

async function archiveVersion(
  admin: SupabaseClient,
  entry: { id: string; version: number | null; content: string | null; source: string | null },
  actorId: string | null,
): Promise<void> {
  const { error } = await admin.from("ai_knowledge_versions").insert({
    knowledge_id: entry.id,
    version: entry.version ?? 1,
    content: entry.content ?? "",
    source: entry.source ?? null,
    created_by: actorId,
  });
  if (error) throw new Error("Failed to preserve knowledge history.");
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
          if (!error && Array.isArray(data) && data.length) {
            const { data: rows, error: metadataError } = await admin.from("ai_knowledge")
              .select("id, source").in("id", data.map((row) => row.id));
            if (metadataError) throw new Error("Failed to retrieve knowledge metadata.");
            const sources = new Map((rows ?? []).map((row) => [row.id, row.source]));
            return { source: "full_text", results: data.map((row) => withMetadata({ ...row, source: sources.get(row.id) ?? null })) };
          }
        } catch {
          /* fall through to text search */
        }
        const term = cleanTerm(query);
        if (!term) return { source: "text", results: [] };
        const { data: fullText, error: textError } = await admin
          .from("ai_knowledge")
          .select("id, category, title, content, source, version, updated_at")
          .eq("is_active", true)
          .textSearch("content_tsv", term, { type: "plain", config: "english" })
          .limit(limit);
        if (!textError && fullText?.length) return { source: "full_text", results: fullText.map(withMetadata) };
        const words = term.split(/\s+/).filter(Boolean).slice(0, 6);
        const { data, error } = await admin
          .from("ai_knowledge")
          .select("id, category, title, content, source, version, updated_at")
          .eq("is_active", true)
          .or(words.flatMap((word) => [`title.ilike.%${word}%`, `content.ilike.%${word}%`]).join(","))
          .limit(limit);
        if (error) throw new Error("Knowledge recall failed.");
        return { source: "text", results: (data ?? []).map(withMetadata) };
      },
    },
    {
      name: "memory_remember",
      description: "Save durable knowledge (versioned, never hard-deleted). Set verification to verified only with a source; otherwise it is assumed. Never store credentials.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["category", "title", "content"],
        optional: ["source", "verification"],
        types: { category: "string", title: "string", content: "string", source: "string", verification: "string" },
      },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const title = String(args.title).trim().slice(0, 300);
        const content = String(args.content).trim().slice(0, 20000);
        if (!title || !content) throw new Error("Title and content are required.");
        const category = String(args.category).slice(0, 40);
        assertNoSecrets(title); assertNoSecrets(content); assertNoSecrets(category);
        const source = encodeSource(args.source, args.verification);
        const { data: existing, error: lookupError } = await admin
          .from("ai_knowledge")
          .select("id, version, content, source")
          .eq("category", category)
          .eq("title", title)
          .eq("is_active", true)
          .maybeSingle();
        if (lookupError) throw new Error("Failed to look up knowledge.");
        if (existing) {
          await archiveVersion(admin, existing, ctx.identity.userId);
          const { data: updated, error } = await admin
            .from("ai_knowledge")
            .update({
              content,
              source,
              version: (existing.version ?? 1) + 1,
              updated_at: new Date().toISOString(),
            })
            .eq("id", existing.id)
            .eq("version", existing.version ?? 1)
            .select("id")
            .maybeSingle();
          if (error) throw new Error("Failed to update knowledge.");
          if (!updated) throw new Error("Knowledge update conflict; reload and retry.");
          return { saved: true, updated: true, id: existing.id, version: (existing.version ?? 1) + 1 };
        }
        const { data, error } = await admin
          .from("ai_knowledge")
          .insert({
            category,
            title,
            content,
            source,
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
      description: "Correct stored knowledge without deleting history. Changed content defaults to assumed; verified requires a source. Never store credentials.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["id", "content"],
        optional: ["source", "verification"],
        types: { id: "string", content: "string", source: "string", verification: "string" },
      },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const id = String(args.id).slice(0, 64);
        const content = String(args.content).trim().slice(0, 20000);
        if (!content) throw new Error("Content is required.");
        assertNoSecrets(content);
        const { data: current, error: lookupError } = await admin
          .from("ai_knowledge")
          .select("id, version, content, source")
          .eq("id", id)
          .maybeSingle();
        if (lookupError) throw new Error("Failed to look up knowledge.");
        if (!current) throw new Error("Knowledge entry not found.");
        const currentMetadata = withMetadata(current);
        const source = encodeSource(
          args.source ?? currentMetadata.source,
          args.verification ?? "assumed",
        );
        await archiveVersion(admin, current, ctx.identity.userId);
        const { data: updated, error } = await admin
          .from("ai_knowledge")
          .update({
            content,
            source,
            version: (current.version ?? 1) + 1,
            updated_at: new Date().toISOString(),
          })
          .eq("id", id)
          .eq("version", current.version ?? 1)
          .select("id")
          .maybeSingle();
        if (error) throw new Error("Failed to update knowledge.");
        if (!updated) throw new Error("Knowledge update conflict; reload and retry.");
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
        return { entries: (data ?? []).map(withMetadata) };
      },
    },
    {
      name: "memory_history",
      description: "Read preserved versions of one knowledge entry.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["id"], optional: ["limit"], types: { id: "string", limit: "number" } },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        const { data, error } = await admin
          .from("ai_knowledge_versions")
          .select("id, version, content, source, created_at")
          .eq("knowledge_id", String(args.id))
          .order("version", { ascending: false })
          .limit(Math.min(50, Math.max(1, Number(args.limit) || 20)));
        if (error) throw new Error("Failed to read knowledge history.");
        return { versions: (data ?? []).map(withMetadata) };
      },
    },
    {
      name: "memory_duplicate_check",
      description: "Find duplicate or contradictory active knowledge entries by title and category.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { optional: ["category", "limit"], types: { category: "string", limit: "number" } },
      handler: async (ctx, args) => {
        const admin = requireAdmin(ctx);
        let query = admin
          .from("ai_knowledge")
          .select("id, category, title, content, version, updated_at")
          .eq("is_active", true)
          .order("updated_at", { ascending: false })
          .limit(Math.min(200, Math.max(1, Number(args.limit) || 100)));
        if (typeof args.category === "string" && args.category.trim()) query = query.eq("category", args.category.trim());
        const { data, error } = await query;
        if (error) throw new Error("Failed to check knowledge duplicates.");
        const groups = new Map<string, { id: string; title: string; content: string; version: number }[]>();
        for (const row of data ?? []) {
          const entry = row as { id: string; category: string; title: string; content: string; version: number };
          const key = `${entry.category}:${entry.title.toLowerCase()}`;
          groups.set(key, [...(groups.get(key) ?? []), entry]);
        }
        const duplicates = [...groups.entries()]
          .filter(([, entries]) => entries.length > 1)
          .map(([key, entries]) => ({
            key,
            count: entries.length,
            contradictory: new Set(entries.map((entry) => entry.content)).size > 1,
            entries,
          }));
        return { checked: (data ?? []).length, duplicates };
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
        assertNoSecrets(String(args.area));
        assertNoSecrets(String(args.decision));
        if (typeof args.rationale === "string") assertNoSecrets(args.rationale);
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