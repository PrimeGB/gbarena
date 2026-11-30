import type { SupabaseClient } from "@supabase/supabase-js";

/*
  GameBattles AI Agent — core types.

  Shared by the central registry, every adapter, and both surfaces (web + Discord).
  Secrets live only in ToolContext.env (server-side Worker env) and are never
  placed on the model message path.
*/

export type AiRole = "owner" | "admin" | "staff" | "senior_staff" | "referee" | "member";

export type ApprovalLevel = "none" | "founder_confirm";

export type RiskLevel = "read" | "write" | "destructive" | "deploy" | "security";

export type ArgType = "string" | "number" | "boolean" | "string[]" | "object";

export interface ArgSchema {
  required?: string[];
  optional?: string[];
  types?: Record<string, ArgType>;
}

export interface Identity {
  userId: string | null;
  role: AiRole | null;
  /** has_staff_permission keys granted to this actor (server-verified). */
  permissions: string[];
  isStaff: boolean;
  isFounder: boolean;
  source: "web" | "discord";
}

export interface ToolResult {
  name: string;
  ok: boolean;
  summary: unknown;
  error?: string;
  needsApproval?: boolean;
  requestId?: string;
  risk?: RiskLevel;
  durationMs?: number;
}

export interface ApprovalRecord {
  id: string;
  toolName: string;
  status: string;
  actorId: string | null;
  runId: string | null;
  risk: string | null;
  args: Record<string, unknown> | null;
}

export interface ApprovalInput {
  runId: string;
  actorId: string | null;
  toolName: string;
  args: Record<string, unknown>;
  risk: RiskLevel;
  summary: string;
}

export interface ApprovalStore {
  create(input: ApprovalInput): Promise<string | null>;
  get(id: string): Promise<ApprovalRecord | null>;
  approve(id: string, actorId: string): Promise<boolean>;
  /** Atomically transition approved -> executed. Returns false if already claimed/executed. */
  claim(id: string, actorId: string): Promise<boolean>;
  reject(id: string, actorId: string, reason: string): Promise<boolean>;
}

export interface ToolContext {
  identity: Identity;
  /** Server-side service-role client. Never exposed to the model. */
  admin: SupabaseClient | null;
  /** Worker env (AI binding, tokens). Never sent to the model. */
  env: Record<string, unknown>;
  signal: AbortSignal;
  runId: string;
  /** Founder's second explicit confirmation for a pending request, if any. */
  confirmedRequestId?: string | null;
  audit: (action: string, detail: Record<string, unknown>) => void | Promise<void>;
  approvals: ApprovalStore;
}

export interface ToolDefinition {
  name: string;
  description: string;
  risk: RiskLevel;
  approval: ApprovalLevel;
  /** has_staff_permission key, or "founder" for Founder-only tools. */
  permission: string;
  args: ArgSchema;
  handler: (ctx: ToolContext, args: Record<string, unknown>) => Promise<unknown>;
}

export interface ToolMeta {
  name: string;
  description: string;
  risk: RiskLevel;
  approval: ApprovalLevel;
  permission: string;
}

export interface AgentRunOptions {
  messages: { role: string; content: string }[];
  runModel: (messages: { role: string; content: string }[], maxTokens?: number) => Promise<string>;
  registry: { invoke(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>; list(): ToolMeta[] };
  ctx: ToolContext;
  maxIterations?: number;
  maxTokens?: number;
}

export interface AgentRunResult {
  reply: string;
  trace: ToolResult[];
  runId: string;
}