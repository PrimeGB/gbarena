import type { SupabaseClient } from "@supabase/supabase-js";

/*
  GameBattles project context — automatically retrieved and injected into every AI
  request so the assistant reasons about the real, current project instead of stale
  seed knowledge. GitHub is the source of truth when configured; otherwise it falls
  back to live database introspection. Cached briefly to avoid repeated fetches.
*/

const CACHE_MS = 5 * 60 * 1000;
let cache: { at: number; text: string } | null = null;

const KEY_FILES = ["AGENTS.md", "package.json", "wrangler.jsonc", "open-next.config.ts"];

function envStr(env: Record<string, unknown>, key: string): string | null {
  const value = env[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

async function githubContext(env: Record<string, unknown>): Promise<string | null> {
  const token = envStr(env, "GITHUB_TOKEN");
  if (!token) return null;
  const repo = envStr(env, "GITHUB_REPO") ?? "PrimeGB/gbarena";
  const branch = envStr(env, "GITHUB_BRANCH") ?? "main";
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "GameBattles-GB-AI",
  };

  const treeRes = await fetch(`https://api.github.com/repos/${repo}/git/trees/${branch}?recursive=1`, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!treeRes.ok) return null;
  const treeData = (await treeRes.json()) as { tree?: { path: string; type: string }[] };
  const paths = (treeData.tree ?? []).filter((e) => e.type === "blob").map((e) => e.path);

  const summarize = (prefix: string, limit: number): string[] =>
    paths.filter((p) => p.startsWith(prefix)).slice(0, limit);

  const sections: string[] = [];
  sections.push(`Repository: ${repo} @ ${branch}`);
  sections.push(`Top-level: ${paths.filter((p) => !p.includes("/")).slice(0, 40).join(", ")}`);
  sections.push(`app routes: ${summarize("app/", 60).join(", ")}`);
  sections.push(`lib modules: ${summarize("lib/", 40).join(", ")}`);
  sections.push(`migrations (${paths.filter((p) => p.startsWith("supabase/migrations/")).length}): ${summarize("supabase/migrations/", 40).join(", ")}`);

  for (const file of KEY_FILES) {
    if (!paths.includes(file)) continue;
    const res = await fetch(`https://api.github.com/repos/${repo}/contents/${encodeURIComponent(file)}?ref=${branch}`, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) continue;
    const data = (await res.json()) as { content?: string; encoding?: string };
    if (typeof data.content === "string") {
      const text = Buffer.from(data.content, data.encoding === "base64" ? "base64" : "utf8").toString("utf8");
      sections.push(`--- ${file} ---\n${text.slice(0, 2500)}`);
    }
  }
  return sections.join("\n");
}

async function databaseContext(admin: SupabaseClient | null): Promise<string> {
  const lines = [
    "GameBattles (gamebattles.app): Next.js 16 + React 19 + Supabase (Postgres, RLS, RPC) + Tailwind 4.",
    "Primary deploy Vercel; Cloudflare OpenNext + Workers AI is the alternate AI/Discord runtime.",
    "Domains: ladders, matches, teams, tournaments, seasons, rankings, XP, awards, forums, friends, messaging, staff moderation.",
  ];
  if (admin) {
    try {
      const { data } = await admin.rpc("gb_ai_project_tables");
      if (Array.isArray(data) && data.length > 0) {
        lines.push(`Live tables: ${(data as string[]).slice(0, 80).join(", ")}`);
      }
    } catch {
      /* RPC may not exist; fall back to static summary */
    }
  }
  return lines.join("\n");
}

export async function getProjectContext(
  env: Record<string, unknown>,
  admin: SupabaseClient | null,
): Promise<string> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.text;
  let text: string;
  try {
    text = (await githubContext(env)) ?? (await databaseContext(admin));
  } catch {
    text = await databaseContext(admin);
  }
  cache = { at: Date.now(), text: text.slice(0, 12000) };
  return cache.text;
}