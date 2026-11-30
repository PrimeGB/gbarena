#!/usr/bin/env node
// Private local development agent.
//
// Runs on the Founder's Windows PC alongside the repository. It polls the cloud
// for narrow task records, plans and executes coding work locally with a local
// model (Ollama), runs typecheck/lint, commits to a development branch when
// authorized, and posts back a summary only. It never sends source code, file
// contents or diffs to the cloud, and never pushes or deploys.

import { config, assertConfigured } from "./config.mjs";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeTask, scopeAllows } from "./protocol.mjs";
import { modelChat, parseToolCall, isAvailable } from "./model.mjs";
import { authorize, grant, reject, taskHash, mode } from "./approval.mjs";
import {
  repoListFiles, repoRead, repoSearch, repoEdit, repoWrite,
  runCommand, runChecks, diffStat, gitBranch, gitCommit,
} from "./tools.mjs";

const SYSTEM = [
  "You are the private GameBattles local development agent running on the Founder's PC.",
  "You can read and search the real repository, edit complete files, create a development branch, run typecheck/lint/tests/build, and commit to that branch.",
  "Reply with ONLY a JSON object to use a tool: {\"tool\":\"<name>\",\"args\":{...}}. Otherwise reply with a short plain-text summary.",
  "Tools: repo_list_files(glob), repo_read(path,max_lines), repo_search(query,glob), repo_edit(path,old_string,new_string), repo_write(path,content), run_command(command), git_branch(name), git_commit(message).",
  "Never push and never deploy. Inspect code before editing. Make complete, coherent edits. After editing, run checks. Report exactly what changed and what remains. Never claim success unless a tool confirmed it.",
].join(" ");

async function cloud(path, init = {}) {
  const response = await fetch(`${config.cloudUrl}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`Cloud ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}`);
  return response.json();
}

const REVIEWER = [
  "You are an independent senior code reviewer. You did not write this change. Review the diff for correctness, security, performance and maintainability, and whether it satisfies the task.",
  "Reply with ONLY JSON: {\"verdict\":\"pass\"|\"issues\",\"critical\":true|false,\"summary\":\"...\"}. Set critical=true only for correctness, security, data-loss or regression problems that must block a commit.",
].join(" ");

function parseReview(raw) {
  const text = String(raw).trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const tryParse = (candidate) => {
    try {
      const v = JSON.parse(candidate);
      if (v && typeof v === "object" && typeof v.verdict === "string") {
        return { verdict: v.verdict, critical: v.critical === true, summary: String(v.summary || "").slice(0, 1000) };
      }
      return null;
    } catch {
      return null;
    }
  };
  const direct = tryParse(text);
  if (direct) return direct;
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first >= 0 && last > first) return tryParse(text.slice(first, last + 1));
  return { verdict: "pass", critical: false, summary: text.slice(0, 1000) };
}

async function reviewDiff(task) {
  const diff = runCommand("git diff");
  const messages = [
    { role: "system", content: REVIEWER },
    {
      role: "user",
      content: `Task: ${task.description}\nRequirements: ${(task.requirements || []).join("; ") || "none"}\n\nDiff:\n${(diff.stdout || "").slice(0, 8000)}`,
    },
  ];
  const reply = await modelChat(messages);
  return parseReview(reply);
}

function actionFor(tool, args) {
  if (tool === "repo_edit" || tool === "repo_write") return { action: "edit", params: { path: String(args.path) } };
  if (tool === "git_commit") return { action: "commit", params: { message: String(args.message) } };
  if (tool === "git_branch") return { action: "branch", params: { name: String(args.name) } };
  if (tool === "run_command") return { action: "checks", params: { command: String(args.command) } };
  return { action: "read", params: {} };
}

function executeTool(name, args, state) {
  switch (name) {
    case "repo_list_files": return repoListFiles(args.glob);
    case "repo_read": return repoRead(args.path, Number(args.max_lines) || 400);
    case "repo_search": return repoSearch(args.query, args.glob);
    case "repo_edit":
      state.edited.add(String(args.path));
      return repoEdit(args.path, String(args.old_string), String(args.new_string));
    case "repo_write":
      state.edited.add(String(args.path));
      return repoWrite(args.path, String(args.content));
    case "run_command": return runCommand(String(args.command));
    case "git_branch": return gitBranch(String(args.name));
    case "git_commit": return gitCommit(String(args.message));
    default: throw new Error(`Unknown tool: ${name}`);
  }
}

export async function runTask(task) {
  const state = { edited: new Set() };
  const th = taskHash(task);
  const branch = `${config.branchPrefix}-${task.task_id}`;
  const checkpoint = (step) => {
    try {
      writeFileSync(
        join(config.repoDir, "local-agent", ".agent-state.json"),
        JSON.stringify({ taskId: task.task_id, step, edited: [...state.edited], at: new Date().toISOString() }),
        "utf8",
      );
    } catch {
      /* checkpoint is best-effort */
    }
  };
  checkpoint(0);
  const messages = [
    { role: "system", content: SYSTEM },
    {
      role: "user",
      content: `Task ${task.task_id} (priority ${task.priority}, approval ${task.approval}, scope ${task.scope}).\nDescription: ${task.description}\nRequirements: ${(task.requirements || []).join("; ") || "none specified"}`,
    },
  ];

  const includeBuild = scopeAllows(task.scope, "build");
  const maxRounds = Math.max(1, config.maxFixRounds);
  let finalText = "";
  let checks = [];
  let verified = false;
  let review = null;
  let reviewRounds = 0;

  for (let round = 0; round <= maxRounds; round += 1) {
    for (let step = 0; step < config.maxSteps; step += 1) {
      const reply = await modelChat(messages);
      const call = parseToolCall(reply);
      if (!call) {
        finalText = reply.trim();
        break;
      }
      let result;
      const { action, params } = actionFor(call.tool, call.args);
      const decision = authorize({ task, action, params, taskHash: th, mode: mode(), cloudApproval: task.approval });
      if (!decision.ok) {
        result = { ok: false, error: decision.reason };
        if (action === "edit" || action === "commit") {
          console.log(`Approval required for ${action} on task ${task.task_id}. Grant with: node index.mjs --approve --task ${task.task_id} --action ${action} --params '${JSON.stringify(params)}' --task-hash ${th}`);
        }
      } else {
        try {
          result = { ok: true, data: executeTool(call.tool, call.args, state) };
        } catch (error) {
          result = { ok: false, error: error instanceof Error ? error.message : "Tool failed." };
        }
      }
      messages.push({ role: "assistant", content: reply });
      messages.push({ role: "user", content: `Tool ${call.tool} ${result.ok ? "succeeded" : "failed"}: ${JSON.stringify(result.data ?? result.error).slice(0, 4000)}` });
      if (result.ok && (call.tool === "repo_edit" || call.tool === "repo_write")) {
        messages.push({ role: "user", content: "You edited files. Do not claim success yet; checks will run automatically. Reply with a short plan or continue." });
      }
      finalText = "";
      checkpoint(round * config.maxSteps + step + 1);
    }

    if (state.edited.size === 0 || !scopeAllows(task.scope, "checks")) {
      verified = state.edited.size === 0;
      break;
    }

    checks = runChecks(includeBuild);
    const failures = checks.filter((c) => c.code !== 0);
    if (failures.length === 0) {
      verified = true;
      if (scopeAllows(task.scope, "review") && reviewRounds < config.maxReviewRounds) {
        review = await reviewDiff(task);
        reviewRounds += 1;
        if (review.critical) {
          verified = false;
          if (round < maxRounds) {
            messages.push({ role: "user", content: `Independent review found critical issues that must be fixed before commit:\n${review.summary}` });
            finalText = "";
            continue;
          }
        }
      }
      break;
    }
    if (round === maxRounds) break;
    const errorText = failures
      .map((c) => `${c.command} failed (exit ${c.code}):\n${(c.stderr || c.stdout || "").slice(0, 1500)}`)
      .join("\n\n");
    messages.push({ role: "user", content: `Checks failed. Diagnose and fix the errors, then stop so checks re-run:\n${errorText}` });
    finalText = "";
  }

  const summaryParts = [];
  if (state.edited.size > 0) summaryParts.push(`Edited ${state.edited.size} file(s).`);
  for (const c of checks) summaryParts.push(`${c.command}: ${c.code === 0 ? "pass" : "fail"}`);
  if (checks.length > 0) summaryParts.push(verified ? "Verified: all checks passed." : "NOT verified: checks still failing.");
  if (review) summaryParts.push(`Review: ${review.verdict}${review.critical ? " (critical)" : ""} — ${review.summary}`);

  const commitDecision = authorize({ task, action: "commit", params: { task_id: task.task_id }, taskHash: th, mode: mode(), cloudApproval: task.approval });
  const canCommit = commitDecision.ok && scopeAllows(task.scope, "commit") && (checks.length === 0 || verified) && (!review || !review.critical);
  if (state.edited.size > 0 && canCommit) {
    gitBranch(branch);
    const commit = gitCommit(`gb-ai: ${task.task_id}`);
    const stat = diffStat();
    summaryParts.push(`Committed on ${branch} (${commit.code === 0 ? "ok" : "failed"}).`);
    if (stat.code === 0 && stat.stdout.trim()) summaryParts.push(`Diff stat: ${stat.stdout.trim().split("\n").slice(-1)[0]}`);
  } else if (state.edited.size > 0) {
    summaryParts.push(`Commit not performed (${commitDecision.reason || (checks.length > 0 && !verified ? "unverified changes" : "scope disallows commit")}).`);
  }

  if (finalText) summaryParts.push(finalText.slice(0, 1000));
  const summary = summaryParts.join(" ") || "No changes were required.";
  return { summary, ok: state.edited.size === 0 || checks.length === 0 || verified };
}

export async function pollOnce() {
  const data = await cloud("/api/local-agent");
  const tasks = (data.tasks || []).map(normalizeTask).filter(Boolean);
  for (const task of tasks) {
    if (task.status !== "pending") continue;
    try {
      await cloud("/api/local-agent", { method: "POST", body: JSON.stringify({ action: "claim", taskId: task.task_id }) });
      const { summary, ok } = await runTask(task);
      await cloud("/api/local-agent", { method: "POST", body: JSON.stringify({ action: "result", taskId: task.task_id, status: ok ? "done" : "failed", summary }) });
      console.log(`[${task.task_id}] ${ok ? "done" : "failed"}: ${summary.slice(0, 120)}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Task failed.";
      await cloud("/api/local-agent", { method: "POST", body: JSON.stringify({ action: "result", taskId: task.task_id, status: "failed", error: message }) }).catch(() => {});
      console.error(`[${task.task_id}] failed: ${message}`);
    }
  }
}

async function selftest() {
  const pkg = repoRead("package.json", 20);
  const list = repoListFiles("app/**/*.tsx");
  const status = runCommand("git status");
  console.log("Local agent selftest");
  console.log(`- repo: ${config.repoDir}`);
  console.log(`- package.json: ${pkg.lines} lines`);
  console.log(`- app tsx files: ${list.count}`);
  console.log(`- git status exit: ${status.code}`);
  console.log(`- ollama available: ${await isAvailable()} (${config.ollamaUrl}, model ${config.model})`);
}

async function main() {
  const argv = process.argv;
  if (argv.includes("--e2e")) return; // test harness imports runTask/pollOnce directly
  if (argv.includes("--approve") || argv.includes("--reject")) {
    const get = (flag) => {
      const index = argv.indexOf(flag);
      return index >= 0 ? argv[index + 1] : null;
    };
    const taskId = get("--task");
    const action = get("--action");
    const paramsRaw = get("--params");
    const th = get("--task-hash");
    if (!taskId || !action) throw new Error("--task and --action are required.");
    let params = {};
    try {
      params = paramsRaw ? JSON.parse(paramsRaw) : {};
    } catch {
      throw new Error("--params must be valid JSON.");
    }
    if (argv.includes("--approve")) console.log(grant({ taskId, action, params, taskHash: th, token: config.token }));
    else console.log(reject({ taskId, action, params, reason: get("--reason"), token: config.token }));
    return;
  }
  if (argv.includes("--resume")) {
    try {
      const state = JSON.parse(readFileSync(join(config.repoDir, "local-agent", ".agent-state.json"), "utf8"));
      console.log(`Recovery checkpoint loaded: task ${state.taskId} at step ${state.step}, ${(state.edited || []).length} file(s) edited.`);
    } catch {
      console.log("No recovery checkpoint found.");
    }
  }
  if (argv.includes("--selftest")) return selftest();
  assertConfigured();
  if (!(await isAvailable())) {
    console.error(`Local model runtime not reachable at ${config.ollamaUrl}. Set OLLAMA_URL/OLLAMA_MODEL and install Ollama if needed.`);
    process.exit(1);
  }
  console.log(`Local agent online. Repo: ${config.repoDir}. Model: ${config.model}. Cloud: ${config.cloudUrl}`);
  for (;;) {
    try {
      await pollOnce();
    } catch (error) {
      console.error(`Poll failed: ${error instanceof Error ? error.message : "error"}`);
    }
    await new Promise((resolve) => setTimeout(resolve, config.pollMs));
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Fatal error.");
  process.exit(1);
});