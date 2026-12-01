import type { ToolDefinition } from "../types";
import { runInspectorTool, INSPECTOR_TOOL_NAMES } from "../inspector";

/*
  Read-only GameBattles inspection tools, re-registered into the central registry.
  The original inspector remains the single implementation; this adapter only adds
  registry metadata and delegates. Permission: staff_access. Risk: read.
*/
const SCHEMAS: Record<string, { required?: string[]; optional?: string[]; types: Record<string, "string" | "number"> }> = {
  inspect_games: { optional: ["limit"], types: { limit: "number" } },
  list_tournaments: { optional: ["status", "limit"], types: { status: "string", limit: "number" } },
  inspect_tournament: { required: ["tournament_id"], types: { tournament_id: "string" } },
  inspect_match: { required: ["match_id"], types: { match_id: "string" } },
  inspect_team: { required: ["team_id"], types: { team_id: "string" } },
  inspect_profile: { required: ["user_id"], types: { user_id: "string" } },
  rankings: { optional: ["season", "scope", "limit"], types: { season: "string", scope: "string", limit: "number" } },
  investigate_site_problem: { required: ["query"], optional: ["limit"], types: { query: "string", limit: "number" } },
};

const DESCRIPTIONS: Record<string, string> = {
  inspect_games: "List distinct games, platforms and ladders sampled from teams, matches and accounts.",
  list_tournaments: "List tournaments (optionally filtered by status). Omit status or use all for all statuses; count is the number returned, not necessarily the total.",
  inspect_tournament: "Inspect one tournament and its registration counts.",
  inspect_match: "Inspect one match, participants and proof count.",
  inspect_team: "Inspect one team and its members.",
  inspect_profile: "Inspect one player profile and season honours count.",
  rankings: "Read season standings or the live rank-point leaderboard.",
  investigate_site_problem: "Search bug reports, suggestions, disputes, staff cases and rate-limit events.",
};

export function inspectorTools(): ToolDefinition[] {
  return INSPECTOR_TOOL_NAMES.map((name) => ({
    name,
    description: DESCRIPTIONS[name] ?? `Read-only inspection: ${name}.`,
    risk: "read" as const,
    approval: "none" as const,
    permission: "staff_access",
    args: SCHEMAS[name] ?? { types: {} },
    handler: async (ctx, args) => {
      const result = await runInspectorTool(name, args, {
        client: ctx.admin,
        isStaff: ctx.identity.isStaff,
        isFounder: ctx.identity.isFounder,
        audit: ctx.audit,
      });
      if (!result.ok) throw new Error(result.error ?? "Inspection failed.");
      return result.summary;
    },
  }));
}