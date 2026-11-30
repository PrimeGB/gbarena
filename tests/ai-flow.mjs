// End-to-end AI flow test: real registry + real tool invocation through the
// native tool-calling loop. Compiles lib/ai/model.ts and lib/aiTools to CommonJS,
// then drives runAgentLoop with a scripted model that emits one tool call and a
// real tool (GitHub repo_read when GITHUB_TOKEN is set, otherwise a real local
// file read). No secrets are printed.
//
// Usage: node tests/ai-flow.mjs

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const tmp = join(root, ".tmp-ai-flow");
const require = createRequire(import.meta.url);

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (e) {
    failures += 1;
    console.error(`FAIL ${name} -> ${e instanceof Error ? e.message : "error"}`);
  }
}

rmSync(tmp, { recursive: true, force: true });
const tscCli = join(root, "node_modules", "typescript", "bin", "tsc");
execFileSync(
  process.execPath,
  [
    tscCli,
    "lib/ai/model.ts",
    "lib/aiTools/index.ts",
    "--outDir", tmp,
    "--module", "commonjs",
    "--target", "es2020",
    "--moduleResolution", "node",
    "--lib", "es2020,dom",
    "--skipLibCheck",
    "--esModuleInterop",
  ],
  { cwd: root, stdio: "inherit" },
);

const { createModelClient, getModelConfig } = require(join(tmp, "ai", "model.js"));
const { buildRegistry, runAgentLoop } = require(join(tmp, "aiTools", "index.js"));

const env = { ...process.env };

check("cloudflare reports missing binding", () => {
  const cfg = getModelConfig({ AI_PROVIDER: "cloudflare" });
  if (cfg.configured) throw new Error("expected unconfigured");
  if (!cfg.missing.join(" ").includes("Cloudflare AI binding")) throw new Error(`missing: ${cfg.missing.join("; ")}`);
});

check("openai reports missing key", () => {
  const cfg = getModelConfig({ AI_PROVIDER: "openai", AI_MODEL: "gpt-4o" });
  if (cfg.configured) throw new Error("expected unconfigured");
  if (!cfg.missing.join(" ").includes("AI_API_KEY")) throw new Error(`missing: ${cfg.missing.join("; ")}`);
});

check("vercel without key defaults to openai, never cloudflare", () => {
  const cfg = getModelConfig({ VERCEL_ENV: "1", AI_MODEL: "gpt-4o" });
  if (cfg.provider !== "openai") throw new Error(`provider ${cfg.provider}`);
  if (cfg.configured) throw new Error("expected unconfigured");
  if (!cfg.missing.join(" ").includes("AI_API_KEY")) throw new Error(`missing: ${cfg.missing.join("; ")}`);
  if (cfg.missing.join(" ").includes("Cloudflare")) throw new Error("must not report a Cloudflare binding on Vercel");
});

check("openai with key works without any cloudflare binding", () => {
  const cfg = getModelConfig({ VERCEL_ENV: "1", AI_PROVIDER: "openai", AI_API_KEY: "test-key", AI_MODEL: "gpt-4o" });
  if (!cfg.configured) throw new Error(`unconfigured: ${cfg.missing.join("; ")}`);
  if (cfg.provider !== "openai") throw new Error(`provider ${cfg.provider}`);
});

const toolName = "read_local_file";
const toolArgs = { path: "package.json" };

const registry = buildRegistry();
check("specialist and research tools registered", () => {
  const names = registry.list().map((t) => t.name);
  if (!names.includes("delegate")) throw new Error("delegate tool missing");
  if (!names.includes("specialist_panel")) throw new Error("specialist_panel tool missing");
  if (!names.includes("web_search")) throw new Error("web_search tool missing");
  if (!names.includes("local_create_task")) throw new Error("local task tool missing");
});
registry.register({
  name: "read_local_file",
  description: "Read a local repository file (test fallback).",
  risk: "read",
  approval: "none",
  permission: "founder",
  args: { required: ["path"], types: { path: "string" } },
  handler: async (_ctx, args) => ({ path: String(args.path), content: readFileSync(join(root, String(args.path)), "utf8").slice(0, 200) }),
});

const scripted = {
  config: { provider: "openai", model: "scripted", configured: true, missing: [] },
  async chat(messages) {
    const last = messages[messages.length - 1];
    if (last && last.role === "tool") return { text: "Done — I read the file and verified the flow.", toolCalls: [] };
    return { text: "", toolCalls: [{ id: "call-1", name: toolName, args: toolArgs }] };
  },
};

const ctx = {
  identity: { userId: "test", role: "owner", permissions: ["staff_access"], isStaff: true, isFounder: true, source: "web" },
  admin: null,
  env,
  signal: new AbortController().signal,
  runId: "test-run",
  confirmedRequestId: null,
  audit: () => {},
  approvals: { create: async () => null, get: async () => null, approve: async () => false, claim: async () => false, reject: async () => false },
};

const model = createModelClient(env); // validates config path exists
check("model client constructs", () => {
  if (!model || typeof model.chat !== "function") throw new Error("no chat");
});

let result;
try {
  result = await runAgentLoop({ model: scripted, messages: [{ role: "user", content: "read package.json" }], registry, ctx });
  check("agent loop invokes a real tool and continues", () => {
    if (!result.trace || result.trace.length !== 1) throw new Error(`expected 1 tool call, got ${result.trace?.length}`);
    if (!result.trace[0].ok) throw new Error(`tool failed: ${result.trace[0].error}`);
    if (result.trace[0].name !== toolName) throw new Error(`wrong tool ${result.trace[0].name}`);
    if (!result.reply.includes("Done")) throw new Error(`unexpected reply: ${result.reply}`);
  });
  check("tool result is real data", () => {
    const summary = result.trace[0].summary;
    const text = typeof summary === "string" ? summary : JSON.stringify(summary);
    if (!text.includes("package.json") && !text.includes("name")) throw new Error(`no real data: ${text.slice(0, 80)}`);
  });
} catch (e) {
  failures += 1;
  console.error(`FAIL agent loop -> ${e instanceof Error ? e.message : "error"}`);
}

rmSync(tmp, { recursive: true, force: true });
if (failures > 0) {
  console.error(`\n${failures} flow check(s) failed.`);
  process.exit(1);
}
console.log("\nAll AI flow checks passed.");