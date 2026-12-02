import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { parseGeneratedTest, readModelStream, sandboxArguments } from "./boundary.mjs";

const workspace = resolve(".");
const path = "tests/cloud-runner-acceptance.test.mjs";
if (existsSync(path)) throw new Error("Acceptance requires a fresh checkout; refusing to overwrite a file.");
const source = readFileSync("lib/localAgentResearch.mjs", "utf8");
const testExports = Object.keys(await import("node:test")).join(", ");
const messages = [
  {
    role: "system",
    content: `You are a coding agent working on an isolated GameBattles checkout. Return ONLY one JSON object with a content string containing a complete node:test file. The content string must contain RAW JAVASCRIPT beginning with import; never include Markdown fences, prose, or another layer of JSON inside it. Inspect the provided real source. Use ONLY import { test } from "node:test"; import assert from "node:assert/strict"; and import { researchProposal, RESEARCH_SOURCES } from "../lib/localAgentResearch.mjs". Do not use Jest APIs, Chai APIs, afterAll, beforeAll, hooks, arrow-IIFE patterns, or any extra imports. Never call suite(), describe(), or it(); this runner only imports test() from node:test. The actual Node test exports are: ${testExports}. Write three independent tests: a valid proposal is accepted; a traversal path is rejected; an unapproved source URL is rejected. For the valid case use exactly { category: "testing", path: "tests/cloud-runner-acceptance.test.mjs", line: 1, source: RESEARCH_SOURCES[0] } and assert.deepEqual(researchProposal(valid), valid). For each rejection case, change only path to "../package.json" or source to "https://example.com", respectively, and assert.equal(researchProposal(invalid), null). Use Node's assert/strict methods only: assert.isNull is not a Node API. Use simple test(name, () => { ... }) blocks. Do not edit the implementation or access the network, environment, or unrelated files.`,
  },
  { role: "user", content: `Create ${path} for this actual project module:\n${source}` },
];

function execute(args) {
  return new Promise((resolveResult, reject) => {
    const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let overflow = false;
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("Isolated test exceeded its execution timeout."));
    }, 65000);
    const collect = chunk => {
      if (output.length + chunk.length > 16000) {
        overflow = true;
        child.kill("SIGTERM");
      } else output += chunk.toString("utf8");
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.on("close", code => {
      clearTimeout(timer);
      if (overflow) reject(new Error("Isolated test exceeded its output limit."));
      else resolveResult({ code, output });
    });
  });
}

let passed = false;
for (let attempt = 1; attempt <= 3; attempt++) {
  console.log(`Actual cloud model generation attempt ${attempt}.`);
  const started = performance.now();
  let lastReport = -Infinity;
  let characters = 0;
  let reply;
  try {
    const response = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "qwen2.5-coder:3b", messages, stream: true,
        format: {
          type: "object", properties: { content: { type: "string" } },
          required: ["content"], additionalProperties: false,
        },
        options: { num_ctx: 4096, num_predict: 1600, num_thread: 4, temperature: 0 },
      }),
      signal: AbortSignal.timeout(480000),
    });
    if (!response.ok) throw new Error(`Cloud-local inference returned HTTP ${response.status}.`);
    reply = await readModelStream(response, progress => {
      characters = progress.characters;
      const elapsed = Math.round((performance.now() - started) / 1000);
      if (elapsed - lastReport >= 30 || progress.completed) {
        console.log(`Actual model progress: ${characters} characters after ${elapsed}s; completed=${progress.completed}.`);
        lastReport = elapsed;
      }
    });
  } catch (error) {
    throw new Error(`Cloud model attempt ${attempt} failed after ${Math.round((performance.now() - started) / 1000)}s with ${characters} characters received.`, { cause: error });
  }
  let content;
  try { content = parseGeneratedTest(reply); }
  catch (error) {
    console.error(`Actual model output validation failed: ${error.message}`);
    if (typeof reply?.message?.content !== "string") throw error;
    messages.push(
      { role: "assistant", content: reply.message.content },
      { role: "user", content: `Repair the structured output exactly as required: ${error.message} Return a single JSON object whose content field is raw JavaScript beginning with import { test } from "node:test";. Do not put JSON or Markdown fences around the JavaScript string value.` },
    );
    continue;
  }
  writeFileSync(path, content, { flag: existsSync(path) ? "w" : "wx" });
  const result = await execute(sandboxArguments(workspace, path));
  console.log(result.output);
  if (result.code === 0) {
    passed = true;
    break;
  }
  messages.push(
    { role: "assistant", content: reply.message.content },
    { role: "user", content: `The actual isolated test failed. Replace the entire test with a repaired version, not the implementation. Use ONLY { test } from node:test and assert from node:assert/strict and import researchProposal, RESEARCH_SOURCES from "../lib/localAgentResearch.mjs". Output one JSON object whose content field contains raw JavaScript, with no prose or Markdown fences and no arrow IIFEs. Use simple test(name, () => { ... }) blocks. Do not call suite(), describe(), or it(); those are not defined by the runner. For the valid case use exactly { category: "testing", path: "tests/cloud-runner-acceptance.test.mjs", line: 1, source: RESEARCH_SOURCES[0] } and assert.deepEqual(researchProposal(valid), valid). For the rejection cases use exactly assert.equal(researchProposal({ ...valid, path: "../package.json" }), null) and assert.equal(researchProposal({ ...valid, source: "https://example.com" }), null). Node's assert/strict does not provide assert.isNull; do not use Chai APIs. The runtime has these exports: ${testExports}. No Jest APIs or hooks. Output:\n${result.output.slice(0, 5000)}` },
  );
}
if (!passed) throw new Error("Real generated test still fails after bounded repair attempts.");
const mutationDirectory = mkdtempSync(join(tmpdir(), "gb-cloud-mutation-"));
try {
  for (const behavior of ["null", "value"]) {
    const mutation = join(mutationDirectory, `${behavior}.mjs`);
    const original = source.replace("export function researchProposal(", "function originalResearchProposal(");
    if (original === source) throw new Error("Required project function was not found for regression validation.");
    writeFileSync(mutation, `${original}\nexport function researchProposal(value) { return ${behavior}; }\n`);
    const regression = await execute(sandboxArguments(workspace, path, mutation));
    if (regression.code === 0) {
      throw new Error(`Generated test missed the ${behavior} behavior regression; acceptance failed.`);
    }
    console.log(`Actual test rejected the ${behavior} behavior regression.`);
  }
} finally {
  rmSync(mutationDirectory, { recursive: true, force: true });
}
const result = {
  verified: true,
  file: path,
  inference: "Qwen 2.5 Coder 3B inside this GitHub-hosted runner",
  execution: "non-root, read-only, network-disabled Docker container",
  regressionChecks: "both always-reject and always-accept mutations rejected",
  deployment: "not attempted",
};
console.log(JSON.stringify(result));
console.log(`Actual generated file:\n${readFileSync(path, "utf8")}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `## Verified cloud acceptance\n\n- Real local inference inside the cloud runner.\n- Actual project test created: \`${path}\`.\n- Test executed successfully in a network-disabled container.\n- No production credentials, commits or deployment.\n`);
}
