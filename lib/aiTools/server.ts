import type { SupabaseClient } from "@supabase/supabase-js";
import { createApprovalStore } from "./approvals";
import { buildRegistry } from "./index";
import type { AiRole, Identity, ToolContext } from "./types";

/*
  Server-side context assembly shared by the web and Discord routes. Identity is
  always derived from the authoritative GameBattles account (never from a username
  or prompt claim). Tokens stay in env and are never placed on the model path.
*/

const ALL_PERMISSIONS = [
  "staff_reports", "basic_moderation", "escalated_reports", "moderation_review",
  "match_review", "awards", "staff_directory", "staff_access", "team_enforcement",
  "audit_log", "manage_staff", "credit_management", "award_recommendation",
];

const ADMIN_PERMISSIONS = ALL_PERMISSIONS.filter((p) => p !== "credit_management");

export function permissionsForRole(role: AiRole | null): string[] {
  if (role === "owner") return [...ALL_PERMISSIONS];
  if (role === "admin") return [...ADMIN_PERMISSIONS];
  if (role === "staff" || role === "senior_staff") {
    return ["staff_reports", "basic_moderation", "escalated_reports", "award_recommendation"];
  }
  if (role === "referee") return ["match_review", "award_recommendation"];
  return [];
}

export interface ResolveIdentityOptions {
  admin: SupabaseClient | null;
  userClient: SupabaseClient | null;
  userId: string | null;
  source: "web" | "discord";
}

export async function resolveIdentity(opts: ResolveIdentityOptions): Promise<Identity> {
  const { admin, userClient, userId, source } = opts;
  let role: AiRole | null = null;
  let permissions: string[] = [];

  if (userClient && userId) {
    const { data: me } = await userClient.from("profiles").select("role").eq("id", userId).maybeSingle();
    role = (me?.role as AiRole) ?? null;
    const { data: perms } = await userClient.rpc("staff_my_permissions");
    permissions = Array.isArray(perms) ? (perms as string[]) : [];
  } else if (admin && userId) {
    const { data: me } = await admin.from("profiles").select("role").eq("id", userId).maybeSingle();
    role = (me?.role as AiRole) ?? null;
    permissions = permissionsForRole(role);
  }

  const isStaff = permissions.includes("staff_access");
  const isFounder = role === "owner" && isStaff;
  return { userId, role, permissions, isStaff, isFounder, source };
}

export interface BuildContextOptions {
  identity: Identity;
  admin: SupabaseClient | null;
  env: Record<string, unknown>;
  runId: string;
  confirmedRequestId?: string | null;
  audit: (action: string, detail: Record<string, unknown>) => void | Promise<void>;
}

export function buildContext(opts: BuildContextOptions): { registry: ReturnType<typeof buildRegistry>; ctx: ToolContext } {
  const registry = buildRegistry();
  const ctx: ToolContext = {
    identity: opts.identity,
    admin: opts.admin,
    env: opts.env,
    signal: new AbortController().signal,
    runId: opts.runId,
    confirmedRequestId: opts.confirmedRequestId ?? null,
    audit: opts.audit,
    approvals: createApprovalStore(opts.admin),
  };
  return { registry, ctx };
}