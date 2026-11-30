import type { SupabaseClient } from "@supabase/supabase-js";

/*
  Cloud project context (CLOUD AI BRAIN).

  The cloud brain must never receive repository source code, file contents, code
  diffs, private configuration or credentials. This context is therefore a
  high-level architecture summary plus live database metadata only. Deep code
  investigation happens in the private local agent, which keeps source local.
*/

const CACHE_MS = 5 * 60 * 1000;
let cache: { at: number; text: string } | null = null;

const ARCHITECTURE = [
  "GameBattles (gamebattles.app): Next.js 16 + React 19 + Supabase (Postgres, RLS, RPC) + Tailwind 4.",
  "Primary deploy Vercel; Cloudflare OpenNext + Workers AI is the alternate AI/Discord runtime.",
  "Domains: ladders, matches, teams, tournaments, seasons, rankings, XP, awards, forums, friends, messaging, staff moderation.",
  "Project rules live in AGENTS.md (no branding/layout changes without approval; no major visual/structural changes without approval).",
  "Repository source is NOT available to the cloud brain. Coding tasks are delegated to the private local agent via local_create_task.",
].join("\n");

async function databaseContext(admin: SupabaseClient | null): Promise<string> {
  const lines = [ARCHITECTURE];
  if (admin) {
    try {
      const { data } = await admin.rpc("gb_ai_project_tables");
      if (Array.isArray(data) && data.length > 0) {
        lines.push(`Live tables: ${(data as string[]).slice(0, 80).join(", ")}`);
      }
    } catch {
      /* RPC may not exist; the static summary is sufficient. */
    }
  }
  return lines.join("\n");
}

export async function getProjectContext(
  _env: Record<string, unknown>,
  admin: SupabaseClient | null,
): Promise<string> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.text;
  const text = (await databaseContext(admin)).slice(0, 8000);
  cache = { at: Date.now(), text };
  return text;
}