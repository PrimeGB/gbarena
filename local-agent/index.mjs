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
  runCommand, runCommandAsync, runChecksAsync, diffStat, gitBranch, gitCommit, alreadyCommitted,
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

async function executeTool(name, args, state) {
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
    case "run_command": return { ok: true, data: await runCommandAsync(String(args.command)) };
    case "git_branch": return gitBranch(String(args.name));
    case "git_commit": return gitCommit(String(args.message));
    default: throw new Error(`Unknown tool: ${name}`);
  }
}

async function postCheckpoint(taskId, payload) {
  try {
    await cloud("/api/local-agent", {
      method: "POST",
      body: JSON.stringify({ action: "checkpoint", taskId, ...payload }),
    });
    return { ok: true, leaseLost: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : "error";
    const leaseLost = /Cloud 409|lease/i.test(message);
    console.error(`Checkpoint post failed for ${taskId}: ${message}`);
    return { ok: false, leaseLost };
  }
}

export async function runTask(task, options = {}) {
  const resume = options.resume || null;
  const owner = options.owner ?? task.lease_owner ?? null;
  const version = Number.isFinite(options.version) ? Number(options.version) : task.version;
  const state = { edited: new Set() };
  const completedSteps = Array.isArray(resume?.completed) ? [...resume.completed] : [];
  let outstandingSteps = Array.isArray(resume?.outstanding) ? [...resume.outstanding] : [];
  const th = taskHash(task);
  const branch = `${config.branchPrefix}-${task.task_id}`;
  let leaseLost = false;
  let stopped = false;
  let heartbeatTimer = null;
  const stopHeartbeat = () => {
    stopped = true;
    if (heartbeatTimer) clearTimeout(heartbeatTimer);
    heartbeatTimer = null;
  };
  const heartbeat = async () => {
    if (stopped || leaseLost || !owner || !Number.isFinite(version)) return;
    try {
      await cloud("/api/local-agent", {
        method: "POST",
        body: JSON.stringify({ action: "heartbeat", taskId: task.task_id, owner, version }),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "error";
      if (/Cloud 409|lease/i.test(message)) {
        leaseLost = true;
        console.error(`Lease lost for ${task.task_id}: ${message}`);
        return;
      }
      console.error(`Heartbeat failed for ${task.task_id}: ${message}`);
    }
    if (!leaseLost && !stopped) heartbeatTimer = setTimeout(heartbeat, config.heartbeatMs);
  };
  const checkpoint = async (step, extra = {}) => {
    const payload = {
      completed: completedSteps,
      outstanding: outstandingSteps,
      plan: extra.plan ?? null,
      findings: extra.findings ?? null,
    };
    try {
      writeFileSync(
        join(config.repoDir, "local-agent", ".agent-state.json"),
        JSON.stringify({ taskId: task.task_id, step, edited: [...state.edited], ...payload, at: new Date().toISOString() }),
        "utf8",
      );
    } catch {
      /* checkpoint is best-effort */
    }
    const result = await postCheckpoint(task.task_id, {
      owner,
      version,
      plan: payload.plan ?? undefined,
      findings: payload.findings ?? undefined,
      completed: payload.completed,
      outstanding: payload.outstanding,
    });
    if (result.leaseLost) leaseLost = true;
  };

  try {
    const prior = alreadyCommitted(task.task_id);
    if (prior.committed) completedSteps.push("commit already present");
    const recoveryContext = resume
      ? `\nRecovery context (resume; do not repeat completed work):\nCompleted: ${(resume.completed || []).join("; ") || "none"}\nOutstanding: ${(resume.outstanding || []).join("; ") || "none"}\nPlan: ${resume.plan || "none"}\nSpecialist findings: ${(resume.findings || []).join("; ") || "none"}`
      : "";
    const messages = [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: `Task ${task.task_id} (priority ${task.priority}, approval ${task.approval}, scope ${task.scope}).\nDescription: ${task.description}\nRequirements: ${(task.requirements || []).join("; ") || "none specified"}${recoveryContext}`,
      },
    ];
    if (owner && Number.isFinite(version)) void heartbeat();
    await checkpoint(resume?.step ?? 0, { plan: resume?.plan ?? task.plan ?? null, findings: resume?.findings ?? null });
    if (leaseLost) {
      return { summary: "Lease lost before execution; no work performed.", ok: false, completed: completedSteps, outstanding: ["lease lost"] };
    }
    if (prior.committed) {
      const summary = `Already committed on ${prior.branch}; no work repeated.`;
      return { summary, ok: true, completed: completedSteps, outstanding: [] };
    }

    const includeBuild = scopeAllows(task.scope, "build");
    const maxRounds = Math.max(1, config.maxFixRounds);
    let finalText = "";
    let checks = [];
    let verified = false;
    let review = null;
    let reviewRounds = 0;

    for (let round = 0; round <= maxRounds; round += 1) {
      for (let step = 0; step < config.maxSteps; step += 1) {
        if (leaseLost) break;
        const reply = await modelChat(messages);
        if (leaseLost) break;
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
            result = { ok: true, data: await executeTool(call.tool, call.args, state) };
          } catch (error) {
            result = { ok: false, error: error instanceof Error ? error.message : "Tool failed." };
            console.error(`Tool ${call.tool} failed: ${result.error}`);
          }
        }
        messages.push({ role: "assistant", content: reply });
        messages.push({ role: "user", content: `Tool ${call.tool} ${result.ok ? "succeeded" : "failed"}: ${JSON.stringify(result.data ?? result.error).slice(0, 4000)}` });
        if (result.ok && (call.tool === "repo_edit" || call.tool === "repo_write")) {
          completedSteps.push(`edited ${String(call.args.path)}`);
          messages.push({ role: "user", content: "You edited files. Do not claim success yet; checks will run automatically. Reply with a short plan or continue." });
        }
        finalText = "";
        await checkpoint(round * config.maxSteps + step + 1);
      }
      if (leaseLost) break;

      if (state.edited.size === 0 || !scopeAllows(task.scope, "checks")) {
        verified = state.edited.size === 0;
        break;
      }

      checks = await runChecksAsync(includeBuild);
      if (leaseLost) break;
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

    if (leaseLost) {
      return { summary: "Lease lost during execution; work stopped to avoid duplicate operations.", ok: false, completed: completedSteps, outstanding: ["lease lost"] };
    }

    for (const c of checks) if (c.code === 0) completedSteps.push(`${c.command} passed`);
    if (checks.length > 0) {
      outstandingSteps = checks.filter((c) => c.code !== 0).map((c) => `fix ${c.command}`);
    }
    if (review?.critical) outstandingSteps.push(`resolve review: ${review.summary.slice(0, 300)}`);

    const summaryParts = [];
    if (state.edited.size > 0) summaryParts.push(`Edited ${state.edited.size} file(s).`);
    for (const c of checks) summaryParts.push(`${c.command}: ${c.code === 0 ? "pass" : "fail"}`);
    if (checks.length > 0) summaryParts.push(verified ? "Verified: all checks passed." : "NOT verified: checks still failing.");
    if (review) summaryParts.push(`Review: ${review.verdict}${review.critical ? " (critical)" : ""} — ${review.summary}`);

    const commitDecision = authorize({ task, action: "commit", params: { task_id: task.task_id }, taskHash: th, mode: mode(), cloudApproval: task.approval });
    const canCommit = commitDecision.ok && scopeAllows(task.scope, "commit") && (checks.length === 0 || verified) && (!review || !review.critical) && !leaseLost;
const priorNow = alreadyCommitted(task.task_id);
  await checkpoint(resume ? (resume.step ?? 0) + 1 : 1, { plan: finalText.slice(0, 8000) || undefined, findings: review ? [review.summary] : undefined });
  if (leaseLost) {
    return { summary: "Lease lost before commit; no commit created.", ok: false, completed: completedSteps, outstanding: ["lease lost"] };
  }
  if (state.edited.size > 0 && canCommit) {
      if (priorNow.committed) {
        summaryParts.push(`Already committed on ${priorNow.branch}; skipped duplicate commit.`);
        if (!completedSteps.includes("commit already present")) completedSteps.push("commit already present");
      } else {
        gitBranch(branch);
        const commit = gitCommit(`gb-ai: ${task.task_id}`);
        const stat = diffStat();
        const detail = commit.code === 0 ? "ok" : (commit.stderr || commit.stdout || "unknown error").trim().slice(0, 200);
        summaryParts.push(`Committed on ${branch} (${detail}).`);
        if (commit.code === 0) completedSteps.push("commit created");
        else outstandingSteps.push("commit failed");
        if (stat.code === 0 && stat.stdout.trim()) summaryParts.push(`Diff stat: ${stat.stdout.trim().split("\n").slice(-1)[0]}`);
      }
    } else if (state.edited.size > 0) {
      summaryParts.push(`Commit not performed (${commitDecision.reason || (checks.length > 0 && !verified ? "unverified changes" : "scope disallows commit")}).`);
      if (!outstandingSteps.includes("commit pending")) outstandingSteps.push("commit pending");
    }

    if (finalText) summaryParts.push(finalText.slice(0, 1000));
    const summary = summaryParts.join(" ") || "No changes were required.";
    if (leaseLost) {
      return { summary: "Lease lost before result; work stopped.", ok: false, completed: completedSteps, outstanding: ["lease lost"] };
    }
    return { summary, ok: state.edited.size === 0 || checks.length === 0 || verified, completed: completedSteps, outstanding: outstandingSteps };
  } finally {
    stopHeartbeat();
  }
}

export async function pollOnce() {
  const data = await cloud("/api/local-agent");
  const tasks = (data.tasks || []).map(normalizeTask).filter(Boolean);
  for (const task of tasks) {
    if (task.status !== "pending") continue;
    const owner = `poll-${process.pid}-${Date.now()}-${task.task_id}`;
    let claimed = null;
    try {
      const claim = await cloud("/api/local-agent", {
        method: "POST",
        body: JSON.stringify({ action: "claim", taskId: task.task_id, owner }),
      });
      claimed = normalizeTask(claim.task) || task;
    } catch (error) {
      console.log(`[${task.task_id}] claim skipped: ${error instanceof Error ? error.message : "unavailable"}`);
      continue;
    }
    try {
      const { summary, ok, outstanding } = await runTask(claimed, { owner, version: claimed.version });
      await cloud("/api/local-agent", {
        method: "POST",
        body: JSON.stringify({ action: "result", taskId: claimed.task_id, owner, version: claimed.version, status: ok ? "done" : "failed", summary, outstanding }),
      });
      console.log(`[${task.task_id}] ${ok ? "done" : "failed"}: ${summary.slice(0, 120)}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Task failed.";
      await cloud("/api/local-agent", {
        method: "POST",
        body: JSON.stringify({ action: "result", taskId: claimed.task_id, owner, version: claimed.version, status: "failed", error: message }),
      }).catch(() => {});
      console.error(`[${task.task_id}] failed: ${message}`);
    }
  }
}

export async function recover() {
  const data = await cloud("/api/local-agent");
  const tasks = (data.tasks || []).map(normalizeTask).filter(Boolean);
  const interrupted = tasks.filter((t) => t.status === "claimed" || t.status === "running");
  if (interrupted.length === 0) {
    console.log("No interrupted tasks to recover.");
    return { recovered: 0, failed: 0, skipped: 0 };
  }
  const owner = `recover-${process.pid}-${Date.now()}`;
  let recovered = 0;
  let failed = 0;
  let skipped = 0;
  for (const task of interrupted) {
    let leased = task;
    try {
      const lease = await cloud("/api/local-agent", {
        method: "POST",
        body: JSON.stringify({ action: "claim", taskId: task.task_id, owner, recover: true }),
      });
      leased = normalizeTask(lease.task) || task;
    } catch (error) {
      skipped += 1;
      console.log(`[${task.task_id}] recovery skipped: ${error instanceof Error ? error.message : "lease unavailable"}`);
      continue;
    }
    const resume = {
      step: Number.isFinite(leased.checkpoint_count) ? leased.checkpoint_count : 0,
      completed: Array.isArray(leased.completed_steps) ? leased.completed_steps : [],
      outstanding: Array.isArray(leased.outstanding_steps) ? leased.outstanding_steps : [],
      plan: typeof leased.plan === "string" ? leased.plan : null,
      findings: Array.isArray(leased.specialist_findings) ? leased.specialist_findings : null,
    };
    try {
      const result = await runTask(leased, { resume, owner, version: leased.version });
      await cloud("/api/local-agent", {
        method: "POST",
        body: JSON.stringify({ action: "result", taskId: leased.task_id, owner, version: leased.version, status: result.ok ? "done" : "failed", summary: `Recovered: ${result.summary}`, outstanding: result.outstanding }),
      });
      recovered += 1;
      console.log(`[${leased.task_id}] recovered: ${result.summary.slice(0, 120)}`);
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : "Recovery failed.";
      await cloud("/api/local-agent", { method: "POST", body: JSON.stringify({ action: "result", taskId: leased.task_id, owner, version: leased.version, status: "failed", error: `Recovery failed: ${message}` }) }).catch(() => {});
      console.error(`[${leased.task_id}] recovery failed: ${message}`);
    }
  }
  return { recovered, failed, skipped };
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
  if (argv.includes("--recover")) {
    assertConfigured();
    if (!(await isAvailable())) {
      console.error(`Local model runtime not reachable at ${config.ollamaUrl}.`);
      process.exit(1);
    }
    const result = await recover();
    console.log(`Recovery complete: ${result.recovered} recovered, ${result.failed} failed, ${result.skipped} skipped.`);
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
  try {
    const recovery = await recover();
    if (recovery.recovered > 0 || recovery.failed > 0 || recovery.skipped > 0) {
      console.log(`Startup recovery: ${recovery.recovered} recovered, ${recovery.failed} failed, ${recovery.skipped} skipped.`);
    }
  } catch (error) {
    console.error(`Startup recovery failed: ${error instanceof Error ? error.message : "error"}`);
  }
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