import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApprovalInput, ApprovalRecord, ApprovalStore } from "./types";

/*
  Supabase-backed approval store with full binding.

  Every request persists the exact tool, exact arguments, actor_id and run_id.
  approve/claim/reject are routed through SECURITY DEFINER RPCs that re-verify the
  actor is a Founder server-side (service-role safe via an explicit p_actor, since
  the Discord surface has no auth.uid()). The RPCs transition status atomically
  (pending -> approved -> executed), which prevents replay and concurrent duplicate
  execution. Any failure (including the migration not being applied) fails closed.
*/
export function createApprovalStore(admin: SupabaseClient | null): ApprovalStore {
  return {
    async create(input: ApprovalInput): Promise<string | null> {
      if (!admin) return null;
      try {
        const { data, error } = await admin
          .from("ai_tool_requests")
          .insert({
            requested_by_ai: true,
            tool_name: input.toolName,
            arguments: input.args,
            status: "pending",
            actor_id: input.actorId,
            run_id: input.runId,
            risk: input.risk,
            summary: input.summary,
          })
          .select("id")
          .single();
        if (error || !data?.id) return null;
        return String(data.id);
      } catch {
        return null;
      }
    },
    async get(id: string): Promise<ApprovalRecord | null> {
      if (!admin || !id) return null;
      try {
        const { data } = await admin
          .from("ai_tool_requests")
          .select("id,tool_name,status,actor_id,run_id,risk,arguments")
          .eq("id", id)
          .maybeSingle();
        if (!data) return null;
        const row = data as {
          id: string;
          tool_name: string;
          status: string;
          actor_id?: string | null;
          run_id?: string | null;
          risk?: string | null;
          arguments?: Record<string, unknown> | null;
        };
        return {
          id: String(row.id),
          toolName: String(row.tool_name),
          status: String(row.status),
          actorId: row.actor_id ?? null,
          runId: row.run_id ?? null,
          risk: row.risk ?? null,
          args: row.arguments ?? null,
        };
      } catch {
        return null;
      }
    },
    async approve(id: string, actorId: string): Promise<boolean> {
      if (!admin || !id || !actorId) return false;
      try {
        const { data, error } = await admin.rpc("gb_ai_approve_tool", { p_request: id, p_actor: actorId });
        return !error && data === true;
      } catch {
        return false;
      }
    },
    async claim(id: string, actorId: string): Promise<boolean> {
      if (!admin || !id || !actorId) return false;
      try {
        const { data, error } = await admin.rpc("gb_ai_claim_tool", { p_request: id, p_actor: actorId });
        return !error && data === true;
      } catch {
        return false;
      }
    },
    async reject(id: string, actorId: string, reason: string): Promise<boolean> {
      if (!admin || !id || !actorId) return false;
      try {
        const { data, error } = await admin.rpc("gb_ai_reject_tool", {
          p_request: id,
          p_actor: actorId,
          p_reason: reason.slice(0, 1000),
        });
        return !error && data === true;
      } catch {
        return false;
      }
    },
  };
}