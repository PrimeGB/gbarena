import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const tmp = join(root, ".tmp-index-test");
const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");

execFileSync(
  process.execPath,
  [
    tscBin,
    "lib/ai/projectIndex.ts",
    "lib/aiTools/security.ts",
    "--outDir",
    ".tmp-index-test",
    "--rootDir",
    "lib",
    "--module",
    "commonjs",
    "--target",
    "es2020",
    "--skipLibCheck",
    "--esModuleInterop",
  ],
  { cwd: root, stdio: "inherit" },
);

const { scanProject, readProjectFile, projectGitHistory } = require(join(tmp, "ai/projectIndex.js"));

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name} -> ${error instanceof Error ? error.message : "error"}`);
  }
}

await check("index includes application routes", async () => {
  const entries = await scanProject(root);
  const paths = new Set(entries.map((entry) => entry.path));
  if (!paths.has("app/api/copilotkit/[[...slug]]/route.ts")) throw new Error("CopilotKit route not indexed");
  if (!paths.has("app/page.tsx")) throw new Error("home page not indexed");
});

await check("index includes migrations and AI tools", async () => {
  const entries = await scanProject(root);
  const paths = new Set(entries.map((entry) => entry.path));
  if (!paths.has("supabase/migrations/20261129190000_ai_brain_memory.sql")) throw new Error("memory migration not indexed");
  if (!paths.has("lib/aiTools/registry.ts")) throw new Error("registry not indexed");
  if (!paths.has("open-next.config.ts")) throw new Error("Cloudflare config not indexed");
  if (!paths.has("public/sw.js")) throw new Error("public service worker not indexed");
});

await check("index excludes dependencies and secrets", async () => {
  const entries = await scanProject(root);
  if (entries.some((entry) => entry.path.startsWith("node_modules/"))) throw new Error("node_modules indexed");
  if (entries.some((entry) => entry.path.startsWith(".next/"))) throw new Error(".next indexed");
  if (entries.some((entry) => entry.path.startsWith(".env"))) throw new Error("env indexed");
});

await check("read project file", async () => {
  const result = await readProjectFile(root, "package.json");
  if (!result.content.includes("gbarena")) throw new Error("unexpected package content");
});

await check("git history", async () => {
  const result = await projectGitHistory(root, 3);
  if (!Array.isArray(result.commits) || result.commits.length === 0) throw new Error("no commits");
});

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${failures ? "FAILURES: " + failures : "All project index checks passed."}`);
process.exit(failures ? 1 : 0);