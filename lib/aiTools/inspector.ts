import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolResult } from "./agent";

/*
  GameBattles AI Brain — read-only inspection tools.

  Every tool is SELECT-only, uses explicit column allowlists (no PII, no secrets),
  enforces limits, and requires staff authorization verified server-side before any
  query runs. There is no raw SQL and no write path. The same implementation is used
  by the web and Discord routes.
*/

export interface InspectorContext {
  client: SupabaseClient | null;
  isStaff: boolean;
  isFounder: boolean;
  audit: (action: string, detail: Record<string, unknown>) => void | Promise<void>;
}

export const INSPECTOR_TOOL_NAMES = [
  "inspect_games",
  "list_tournaments",
  "inspect_tournament",
  "inspect_match",
  "inspect_team",
  "inspect_profile",
  "rankings",
  "investigate_site_problem",
] as const;

export type InspectorToolName = (typeof INSPECTOR_TOOL_NAMES)[number];

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 25;

function clampLimit(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.trunc(n)));
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function sanitizeTerm(value: unknown): string {
  return typeof value === "string" ? value.replace(/[^a-zA-Z0-9 ]/g, " ").trim().slice(0, 60) : "";
}

type ArgType = "string" | "number";
interface ArgSchema {
  required: string[];
  optional: string[];
  types: Record<string, ArgType>;
}

const ARG_SCHEMAS: Record<InspectorToolName, ArgSchema> = {
  inspect_games: { required: [], optional: ["limit"], types: { limit: "number" } },
  list_tournaments: { required: [], optional: ["status", "limit"], types: { status: "string", limit: "number" } },
  inspect_tournament: { required: ["tournament_id"], optional: [], types: { tournament_id: "string" } },
  inspect_match: { required: ["match_id"], optional: [], types: { match_id: "string" } },
  inspect_team: { required: ["team_id"], optional: [], types: { team_id: "string" } },
  inspect_profile: { required: ["user_id"], optional: [], types: { user_id: "string" } },
  rankings: { required: [], optional: ["season", "scope", "limit"], types: { season: "string", scope: "string", limit: "number" } },
  investigate_site_problem: { required: ["query"], optional: ["limit"], types: { query: "string", limit: "number" } },
};

function validateArgs(name: InspectorToolName, args: Record<string, unknown>): Record<string, unknown> {
  const schema = ARG_SCHEMAS[name];
  const allowed = new Set([...schema.required, ...schema.optional]);
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) throw new Error(`Unexpected argument: ${key}`);
  }
  for (const key of schema.required) {
    if (!(key in args)) throw new Error(`Missing argument: ${key}`);
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    const type = schema.types[key];
    if (type === "string") {
      if (typeof value !== "string" || value.trim().length === 0) throw new Error(`Invalid argument: ${key}`);
      clean[key] = value.trim();
    } else if (type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Invalid argument: ${key}`);
      clean[key] = value;
    }
  }
  return clean;
}

const PROFILE_COLUMNS =
  "id,username,role,wins,losses,xp,rating_points,rank_points,gb_wins,gb_losses,suspended,created_at";

const TOURNAMENT_COLUMNS =
  "id,title,platform,game,format,team_size,starts_at,status,entry_fee,prize,competition_type,registration_open";

const MATCH_COLUMNS =
  "id,platform,category,game,ladder,game_mode,status,posting_team_id,accepting_team_id,winning_team_id,losing_team_id,posting_team_score,accepting_team_score,finalized,dispute_status,completed_at";

const TEAM_COLUMNS = "id,name,tag,owner_id,platform,game,ladder,wins,losses,xp,rating_points";

async function inspectGames(ctx: InspectorContext, args: Record<string, unknown>) {
  const client = ctx.client!;
  const limit = clampLimit(args.limit);
  const [teams, matches, accounts] = await Promise.all([
    client.from("teams").select("category,game,ladder,platform").limit(limit * 4),
    client.from("matches").select("category,game,ladder,game_mode,platform").eq("status", "completed").limit(limit * 4),
    client.from("gaming_accounts").select("platform,category,game,verified").limit(limit * 4),
  ]);
  const games = new Set<string>();
  const platforms = new Set<string>();
  const ladders = new Set<string>();
  for (const row of [...(teams.data ?? []), ...(matches.data ?? []), ...(accounts.data ?? [])]) {
    const r = row as Record<string, unknown>;
    if (r.game) games.add(String(r.game));
    if (r.category) games.add(String(r.category));
    if (r.platform) platforms.add(String(r.platform));
    if (r.ladder) ladders.add(String(r.ladder));
  }
  return {
    games: [...games].slice(0, limit * 3),
    platforms: [...platforms],
    ladders: [...ladders].slice(0, limit * 3),
    note: "Distinct values from teams, completed matches and gaming accounts (sampled).",
  };
}

async function listTournaments(ctx: InspectorContext, args: Record<string, unknown>) {
  const client = ctx.client!;
  const limit = clampLimit(args.limit);
  let query = client.from("tournaments").select(TOURNAMENT_COLUMNS).order("starts_at", { ascending: false }).limit(limit);
  const requestedStatus = asString(args.status);
  const status = requestedStatus?.toLowerCase() === "all" ? null : requestedStatus;
  if (status) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) throw error;
  return { count: data?.length ?? 0, limit, status: status ?? "all", tournaments: data ?? [] };
}

async function inspectTournament(ctx: InspectorContext, args: Record<string, unknown>) {
  const client = ctx.client!;
  const id = asString(args.tournament_id);
  if (!id) throw new Error("tournament_id is required.");
  const { data: tournament, error } = await client
    .from("tournaments")
    .select(TOURNAMENT_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!tournament) return { found: false, tournament_id: id };
  const [teamRegs, playerRegs] = await Promise.all([
    client.from("tournament_registrations").select("id", { count: "exact", head: true }).eq("tournament_id", id),
    client.from("tournament_player_registrations").select("player_id", { count: "exact", head: true }).eq("tournament_id", id),
  ]);
  return {
    found: true,
    tournament,
    team_registrations: teamRegs.count ?? 0,
    player_registrations: playerRegs.count ?? 0,
  };
}

async function inspectMatch(ctx: InspectorContext, args: Record<string, unknown>) {
  const client = ctx.client!;
  const id = asString(args.match_id);
  if (!id) throw new Error("match_id is required.");
  const { data: match, error } = await client.from("matches").select(MATCH_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!match) return { found: false, match_id: id };
  const [participants, proofs] = await Promise.all([
    client.from("match_participants").select("team_id,user_id,username_at_match,game").eq("match_id", id).limit(50),
    client.from("match_proofs").select("id", { count: "exact", head: true }).eq("match_id", id),
  ]);
  return { found: true, match, participants: participants.data ?? [], proof_count: proofs.count ?? 0 };
}

async function inspectTeam(ctx: InspectorContext, args: Record<string, unknown>) {
  const client = ctx.client!;
  const id = asString(args.team_id);
  if (!id) throw new Error("team_id is required.");
  const { data: team, error } = await client.from("teams").select(TEAM_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!team) return { found: false, team_id: id };
  const { data: members } = await client
    .from("team_members")
    .select("user_id,role,joined_at")
    .eq("team_id", id)
    .limit(50);
  return { found: true, team, members: members ?? [] };
}

async function inspectProfile(ctx: InspectorContext, args: Record<string, unknown>) {
  const client = ctx.client!;
  const id = asString(args.user_id);
  if (!id) throw new Error("user_id is required.");
  const { data: profile, error } = await client.from("profiles").select(PROFILE_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!profile) return { found: false, user_id: id };
  const { count } = await client
    .from("season_honours")
    .select("id", { count: "exact", head: true })
    .eq("entity_id", id);
  return { found: true, profile, season_honours: count ?? 0 };
}

async function rankings(ctx: InspectorContext, args: Record<string, unknown>) {
  const client = ctx.client!;
  const limit = clampLimit(args.limit);
  const season = asString(args.season);
  const scope = asString(args.scope);
  if (season) {
    let query = client
      .from("season_standings_archive")
      .select("entity_id,name,kind,scope,wins,losses,place")
      .eq("season_id", season)
      .order("place", { ascending: true })
      .limit(limit);
    if (scope) query = query.eq("scope", scope);
    const { data, error } = await query;
    if (error) throw error;
    return { season, scope: scope ?? "all", count: data?.length ?? 0, standings: data ?? [] };
  }
  const { data, error } = await client
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .order("rank_points", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return { scope: scope ?? "all", count: data?.length ?? 0, players: data ?? [] };
}

async function investigateSiteProblem(ctx: InspectorContext, args: Record<string, unknown>) {
  const client = ctx.client!;
  const term = sanitizeTerm(args.query);
  const limit = clampLimit(args.limit);
  const [bugs, suggestions, disputes, cases, rateLimits] = await Promise.all([
    client.from("community_bug_reports").select("id,title,status,created_at").ilike("title", `%${term}%`).limit(limit),
    client.from("community_suggestions").select("id,title,status,created_at").ilike("title", `%${term}%`).limit(limit),
    client.from("dispute_tickets").select("id,dispute_reason,status,created_at").ilike("dispute_reason", `%${term}%`).limit(limit),
    client.from("staff_cases").select("id,title,status,priority,created_at").ilike("title", `%${term}%`).limit(limit),
    client.from("rate_limit_events").select("id,action,created_at").ilike("action", `%${term}%`).limit(limit),
  ]);
  return {
    query: term,
    bug_reports: bugs.data ?? [],
    suggestions: suggestions.data ?? [],
    disputes: disputes.data ?? [],
    staff_cases: cases.data ?? [],
    rate_limit_events: rateLimits.data ?? [],
    note: "Read-only matches across bug reports, suggestions, disputes, staff cases and rate-limit events.",
  };
}

const handlers: Record<
  InspectorToolName,
  (ctx: InspectorContext, args: Record<string, unknown>) => Promise<unknown>
> = {
  inspect_games: inspectGames,
  list_tournaments: listTournaments,
  inspect_tournament: inspectTournament,
  inspect_match: inspectMatch,
  inspect_team: inspectTeam,
  inspect_profile: inspectProfile,
  rankings,
  investigate_site_problem: investigateSiteProblem,
};

export async function runInspectorTool(
  name: string,
  args: Record<string, unknown>,
  ctx: InspectorContext,
): Promise<ToolResult> {
  if (!ctx.isStaff) {
    return { name, ok: false, summary: null, error: "Staff access required." };
  }
  if (!ctx.client) {
    return { name, ok: false, summary: null, error: "Inspection backend unavailable." };
  }
  const handler = handlers[name as InspectorToolName];
  if (!handler) {
    return { name, ok: false, summary: null, error: "Unknown tool." };
  }
  let cleanArgs: Record<string, unknown>;
  try {
    cleanArgs = validateArgs(name as InspectorToolName, args ?? {});
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid arguments.";
    await ctx.audit(`tool:${name}`, { args, ok: false, error: message });
    return { name, ok: false, summary: null, error: "Invalid arguments." };
  }
  try {
    const summary = await handler(ctx, cleanArgs);
    await ctx.audit(`tool:${name}`, { args: cleanArgs, ok: true });
    return { name, ok: true, summary };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tool failed.";
    console.error(`GB-AI tool ${name} failed:`, message);
    await ctx.audit(`tool:${name}`, { args: cleanArgs, ok: false, error: message });
    return { name, ok: false, summary: null, error: "Tool failed." };
  }
}