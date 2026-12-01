import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertSafePath } from "../aiTools/security";

const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  ".next-build",
  ".git",
  ".open-next",
  ".vercel",
  "dist",
  "coverage",
  ".turbo",
  ".tmp-ai-test",
  ".tmp-web-test",
]);

const SKIP_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf", ".zip", ".gz",
  ".woff", ".woff2", ".ttf", ".eot", ".mp4", ".webm", ".wasm", ".map",
]);

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_INDEX_FILES = 5000;

export interface ProjectIndexEntry {
  path: string;
  kind: string;
  summary: string;
  contentHash: string;
  sizeBytes: number;
}

function kindFor(file: string): string {
  const normalized = file.replace(/\\/g, "/");
  if (normalized.startsWith("supabase/migrations/")) return "migration";
  if (normalized.startsWith("app/api/")) return "api";
  if (normalized.startsWith("app/") && /\/page\.(tsx|ts|jsx|js)$/.test(normalized)) return "page";
  if (normalized.startsWith("app/") && /\/layout\.(tsx|ts|jsx|js)$/.test(normalized)) return "layout";
  if (normalized.startsWith("components/")) return "component";
  if (normalized.startsWith("lib/aiTools/")) return "ai-tool";
  if (normalized.startsWith("lib/ai/") || normalized.startsWith("lib/ai")) return "ai";
  if (normalized.startsWith("lib/")) return "lib";
  if (normalized.startsWith("local-agent/")) return "local-agent";
  if (normalized.startsWith("tests/") || normalized.startsWith("scripts/")) return "test";
  if (normalized === "package.json" || normalized === "tsconfig.json" || normalized === "wrangler.jsonc" || normalized === "next.config.ts") return "config";
  return "source";
}

function summarize(file: string): string {
  return `${kindFor(file)}: ${file.replace(/\\/g, "/")}`.slice(0, 600);
}

async function walk(root: string, relative: string, out: ProjectIndexEntry[]): Promise<void> {
  if (out.length >= MAX_INDEX_FILES) return;
  const absolute = path.join(root, relative);
  let entries;
  try {
    entries = await readdir(absolute, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= MAX_INDEX_FILES) return;
    const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walk(root, childRelative, out);
      continue;
    }
    if (!entry.isFile()) continue;
    if (entry.name === ".agent-state.json" || entry.name === ".DS_Store" || entry.name.endsWith(".log")) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (SKIP_EXTENSIONS.has(ext)) continue;
    if (entry.name.startsWith(".env") || entry.name.endsWith(".pem") || entry.name.endsWith(".key")) continue;
    try {
      assertSafePath(childRelative, { forWrite: false });
      const info = await stat(path.join(root, childRelative));
      if (info.size > MAX_FILE_BYTES) continue;
      const content = await readFile(path.join(root, childRelative), "utf8");
      out.push({
        path: childRelative.replace(/\\/g, "/"),
        kind: kindFor(childRelative),
        summary: summarize(childRelative),
        contentHash: createHash("sha256").update(content).digest("hex"),
        sizeBytes: info.size,
      });
    } catch {
      /* unreadable/binary file: skip */
    }
  }
}

export async function scanProject(root = process.cwd()): Promise<ProjectIndexEntry[]> {
  const out: ProjectIndexEntry[] = [];
  const roots = ["app", "components", "lib", "public", "supabase/migrations", "local-agent", "tests", "scripts"];
  for (const dir of roots) await walk(root, dir, out);
  for (const file of [
    "package.json",
    "tsconfig.json",
    "wrangler.jsonc",
    "next.config.ts",
    "open-next.config.ts",
    "cloudflare-env.d.ts",
    "eslint.config.mjs",
    "postcss.config.mjs",
    "AGENTS.md",
    "README.md",
  ]) {
    try {
      const content = await readFile(path.join(root, file), "utf8");
      out.push({
        path: file,
        kind: kindFor(file),
        summary: summarize(file),
        contentHash: createHash("sha256").update(content).digest("hex"),
        sizeBytes: content.length,
      });
    } catch {
      /* optional root file */
    }
  }
  return out;
}

export async function refreshProjectIndex(admin: SupabaseClient, root = process.cwd()): Promise<{ indexed: number; commit: string | null }> {
  const entries = await scanProject(root);
  const commit = await currentCommit(root);
  for (const entry of entries) {
    const { error } = await admin.from("ai_project_index").upsert(
      {
        path: entry.path,
        kind: entry.kind,
        summary: entry.summary,
        content_hash: entry.contentHash,
        size_bytes: entry.sizeBytes,
        git_commit: commit,
        indexed_at: new Date().toISOString(),
      },
      { onConflict: "path" },
    );
    if (error) throw new Error("Project index refresh failed.");
  }
  return { indexed: entries.length, commit };
}

export async function searchProjectIndex(admin: SupabaseClient, query: string, limit = 10): Promise<unknown> {
  const term = String(query).replace(/[^a-zA-Z0-9 ]/g, " ").trim().slice(0, 80);
  if (!term) return { query, results: [] };
  const { data, error } = await admin
    .from("ai_project_index")
    .select("path, kind, summary, indexed_at")
    .or(`path.ilike.%${term}%,summary.ilike.%${term}%`)
    .order("indexed_at", { ascending: false })
    .limit(Math.min(50, Math.max(1, Number(limit) || 10)));
  if (error) throw new Error("Project index search failed.");
  return { query: term, results: data ?? [] };
}

export async function readProjectFile(root: string, file: string): Promise<unknown> {
  const safe = assertSafePath(file, { forWrite: false });
  if (safe.startsWith(".git/") || safe.startsWith("node_modules/")) throw new Error("That path is not indexable.");
  const absolute = path.join(root, safe);
  const resolvedRoot = await realpath(root);
  const resolved = await realpath(absolute);
  const relative = path.relative(resolvedRoot, resolved);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("That path is outside the project.");
  }
  assertSafePath(relative, { forWrite: false });
  const info = await stat(absolute);
  if (info.size > MAX_FILE_BYTES) throw new Error("File is too large.");
  const content = await readFile(absolute, "utf8");
  return { path: safe, size: info.size, content: content.slice(0, 20000) };
}

export async function projectArchitecture(admin: SupabaseClient): Promise<unknown> {
  const { data, error } = await admin
    .from("ai_project_index")
    .select("kind, path, summary")
    .order("kind")
    .limit(500);
  if (error) throw new Error("Project index is unavailable.");
  const counts: Record<string, number> = {};
  for (const row of data ?? []) {
    const kind = String((row as Record<string, unknown>).kind ?? "source");
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return { counts, entries: (data ?? []).slice(0, 100) };
}

export async function projectStatus(admin: SupabaseClient): Promise<unknown> {
  const { data, error, count } = await admin
    .from("ai_project_index")
    .select("indexed_at", { count: "exact" })
    .order("indexed_at", { ascending: false })
    .limit(1);
  if (error) throw new Error("Project index is unavailable.");
  return { indexedFiles: count ?? 0, lastIndexedAt: data?.[0]?.indexed_at ?? null };
}

export async function currentCommit(root = process.cwd()): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", ["rev-parse", "HEAD"], { cwd: root, timeout: 5000 }, (error, stdout) => {
      resolve(error ? null : stdout.trim());
    });
  });
}

export async function projectGitHistory(root = process.cwd(), limit = 15): Promise<unknown> {
  const count = Math.min(50, Math.max(1, Number(limit) || 15));
  return new Promise((resolve) => {
    execFile("git", ["log", `-${count}`, "--pretty=format:%h%x09%ad%x09%s", "--date=short"], { cwd: root, timeout: 5000 }, (error, stdout) => {
      if (error) {
        resolve({ error: "Git history is unavailable." });
        return;
      }
      resolve({
        commits: stdout
          .split("\n")
          .filter(Boolean)
          .map((line) => {
            const [hash, date, ...subject] = line.split("\t");
            return { hash, date, subject: subject.join("\t") };
          }),
      });
    });
  });
}