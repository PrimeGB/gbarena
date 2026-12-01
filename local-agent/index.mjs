#!/usr/bin/env node
// Private local development agent.
//
// Runs on the Founder's Windows PC alongside the repository. It polls the cloud
// for narrow task records, plans and executes coding work locally with a local
// model (Ollama), runs typecheck/lint, commits to a development branch when
// authorized, and posts back a summary only. It never sends source code, file
// contents or diffs to the cloud, and never pushes or deploys.

import { config, assertConfigured } from "./config.mjs";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeTask, scopeAllows } from "./protocol.mjs";
import { modelChat, parseToolCall, isAvailable } from "./model.mjs";
import { authorize, grant, reject, taskHash, mode } from "./approval.mjs";
import {
  repoListFiles, repoRead, repoSearch, repoEdit, repoWrite,
  runCommand, runCommandAsync, runChecksAsync, diffStatAsync, gitBranchAsync, gitCommitAsync, alreadyCommittedAsync,
  beginWorkspace,
} from "./tools.mjs";

const SYSTEM = [
  "You are the private GameBattles local development agent running on the Founder's PC.",
  "You can read and search the real repository, edit complete files, create a development branch, run typecheck/lint/tests/build, and commit to that branch.",
  "Reply with ONLY a JSON object to use a tool: {\"tool\":\"<name>\",\"args\":{...}}. Otherwise reply with a short plain-text summary.",
  "Tools: repo_list_files(glob), repo_read(path,max_lines), repo_search(query,glob), repo_edit(path,old_string,new_string), repo_write(path,content), run_command(command), git_branch(name), git_commit(message).",
  "Never push and never deploy. Inspect code before editing. Make complete, coherent edits. After editing, run checks. Report exactly what changed and what remains. Never claim success unless a tool confirmed it.",
].join(" ");
const TOOL_NAMES = new Set([
  "repo_list_files", "repo_read", "repo_search", "repo_edit", "repo_write",
  "run_command", "git_branch", "git_commit",
]);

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
      if (v && typeof v === "object" && ["pass", "issues"].includes(v.verdict) && typeof v.critical === "boolean") {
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
  throw new Error("Local review did not return a valid verdict.");
}

async function reviewDiff(task) {
  const diff = await runCommandAsync("git diff");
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
      { const result = repoEdit(args.path, String(args.old_string), String(args.new_string));
        state.edited.add(String(args.path));
        return result; }
    case "repo_write":
      { const result = repoWrite(args.path, String(args.content));
        state.edited.add(String(args.path));
        return result; }
    case "run_command": {
      const result = await runCommandAsync(String(args.command));
      if (result.code !== 0) throw new Error(`Command failed (exit ${result.code}).`);
      return result;
    }
    case "git_branch":
    case "git_commit": throw new Error("Branching and committing are managed by the worker after authorization and verification.");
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
  const failedTools = new Set();
  const completedSteps = Array.isArray(resume?.completed) ? [...resume.completed] : [];
  let outstandingSteps = Array.isArray(resume?.outstanding) ? [...resume.outstanding] : [];
  const th = taskHash(task);
  const branch = `${config.branchPrefix}-${task.task_id}`;
  if (!owner || !Number.isSafeInteger(version) || version < 1 || task.status !== "running" ||
      task.lease_owner !== owner || task.version !== version) {
    return { summary: "Task has no valid running ownership lease; no work performed.", ok: false, completed: [], outstanding: ["valid lease required"] };
  }
  let workspaceStarted = false;
  let baselineStarted = false;
  let successfulTools = 0;
  let leaseLost = false;
  let stopped = false;
  let heartbeatTimer = null;
  const stopHeartbeat = () => {
    stopped = true;
    if (heartbeatTimer) clearTimeout(heartbeatTimer);
    heartbeatTimer = null;
  };
  const renewLease = async () => {
    if (stopped || leaseLost || !owner || !Number.isFinite(version)) return false;
    try {
      await cloud("/api/local-agent", {
        method: "POST",
        body: JSON.stringify({ action: "heartbeat", taskId: task.task_id, owner, version }),
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "error";
      leaseLost = true;
      console.error(`Heartbeat failed for ${task.task_id}: ${message}`);
      return false;
    }
  };
  const heartbeat = async () => {
    if (stopped || leaseLost || !owner || !Number.isFinite(version)) return;
    const renewed = await renewLease();
    if (renewed && !leaseLost && !stopped) heartbeatTimer = setTimeout(heartbeat, config.heartbeatMs);
  };
  const checkpoint = async (step, extra = {}) => {
    const payload = {
      completed: completedSteps,
      outstanding: outstandingSteps,
      plan: extra.plan ?? null,
      findings: extra.findings ?? null,
      details: extra.details ?? null,
    };
    try {
      mkdirSync(config.stateDir, { recursive: true });
      writeFileSync(
        join(config.stateDir, "checkpoint.json"),
        JSON.stringify({ taskId: task.task_id, step, edited: [...state.edited], ...payload, at: new Date().toISOString() }),
        "utf8",
      );
    } catch (error) {
      console.error(`Local checkpoint could not be saved: ${error instanceof Error ? error.message : "write failed"}`);
    }
    const result = await postCheckpoint(task.task_id, {
      owner,
      version,
      // Model-generated prose remains local: it can contain repository text.
      completed: payload.completed,
      outstanding: payload.outstanding,
    });
    if (!result.ok) leaseLost = true;
  };

  try {
    const prior = await alreadyCommittedAsync(task.task_id);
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
    if (!(await renewLease())) {
      return { summary: "Lease could not be verified before execution; no work performed.", ok: false, completed: completedSteps, outstanding: ["lease verification failed"] };
    }
    heartbeatTimer = setTimeout(heartbeat, config.heartbeatMs);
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
          if (successfulTools === 0) {
            messages.push({ role: "assistant", content: reply });
            messages.push({ role: "user", content: "No repository action has succeeded. Use an authorized repository tool before reporting completion." });
            continue;
          }
          break;
        }
        let result;
        const toolLabel = TOOL_NAMES.has(call.tool) ? call.tool : "unknown repository tool";
        const { action, params } = actionFor(call.tool, call.args);
        const capability = action === "edit" ? "edit" : action === "checks" ? "checks" : action;
        const decision = ["git_branch", "git_commit"].includes(call.tool)
          ? { ok: false, reason: "Git mutations are managed by the worker, not model tool calls." }
          : scopeAllows(task.scope, capability)
          ? authorize({ task, action, params, taskHash: th, mode: mode(), cloudApproval: task.approval })
          : { ok: false, reason: `Task scope does not allow ${capability}.` };
        if (!decision.ok) {
          result = { ok: false, error: decision.reason };
          if (action === "edit" || action === "commit") {
            console.log(`Approval required for ${action} on task ${task.task_id}. Grant with: node index.mjs --approve --task ${task.task_id} --action ${action} --params '${JSON.stringify(params)}' --task-hash ${th}`);
          }
        } else {
          try {
            if (!(await renewLease())) break;
            if ((action === "edit" || action === "checks") && !baselineStarted) {
              beginWorkspace(task.task_id);
              baselineStarted = true;
            }
            if (action === "edit" && !workspaceStarted) {
              if (!scopeAllows(task.scope, "branch")) throw new Error("Task scope does not allow a development branch.");
              const created = await gitBranchAsync(branch);
              if (created.code !== 0) throw new Error("Development branch setup failed.");
              workspaceStarted = true;
            }
            result = { ok: true, data: await executeTool(call.tool, call.args, state) };
          } catch (error) {
            result = { ok: false, error: error instanceof Error ? error.message : "Tool failed." };
            console.error(`Tool ${call.tool} failed: ${result.error}`);
          }
        }
        if (result.ok) {
          failedTools.delete(toolLabel);
          successfulTools += 1;
          if (action !== "edit") completedSteps.push(`${call.tool} succeeded`);
        }
        else failedTools.add(toolLabel);
        messages.push({ role: "assistant", content: reply });
        messages.push({ role: "user", content: `Tool ${call.tool} ${result.ok ? "succeeded" : "failed"}: ${JSON.stringify(result.data ?? result.error).slice(0, 4000)}` });
        if (result.ok && (call.tool === "repo_edit" || call.tool === "repo_write")) {
          completedSteps.push("edited file");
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
    if (review?.critical) outstandingSteps.push("resolve local review findings");
    if (successfulTools === 0) outstandingSteps.push("no verified repository action");
    for (const tool of failedTools) outstandingSteps.push(`resolve failed ${tool}`);

    const summaryParts = [];
    if (state.edited.size > 0) summaryParts.push(`Edited ${state.edited.size} file(s).`);
    for (const c of checks) summaryParts.push(`${c.command}: ${c.code === 0 ? "pass" : "fail"}`);
    if (checks.length > 0) summaryParts.push(verified ? "Verified: all checks passed." : "NOT verified: checks still failing.");
    if (review) summaryParts.push(`Review: ${review.critical ? "blocked" : review.verdict === "pass" ? "passed" : "non-blocking findings"}.`);

    const commitDecision = state.edited.size > 0 && verified && checks.length > 0 && failedTools.size === 0
      ? authorize({ task, action: "commit", params: { task_id: task.task_id }, taskHash: th, mode: mode(), cloudApproval: task.approval })
      : { ok: false, reason: "No verified changes are ready to commit." };
    const canCommit = commitDecision.ok && scopeAllows(task.scope, "commit") && checks.length > 0 && verified && (!review || !review.critical) && !leaseLost;
    const priorNow = await alreadyCommittedAsync(task.task_id);
    await checkpoint(resume ? (resume.step ?? 0) + 1 : 1, { details: { summary: finalText, review } });
    if (owner && Number.isFinite(version) && !(await renewLease())) leaseLost = true;
    if (leaseLost) {
      return { summary: "Lease lost before commit; no commit created.", ok: false, completed: completedSteps, outstanding: ["lease lost"] };
    }
    if (state.edited.size > 0 && canCommit) {
      if (priorNow.committed) {
        summaryParts.push(`Already committed on ${priorNow.branch}; skipped duplicate commit.`);
        if (!completedSteps.includes("commit already present")) completedSteps.push("commit already present");
      } else {
        const commit = await gitCommitAsync(`gb-ai: ${task.task_id}`, task.task_id);
        const stat = await diffStatAsync();
        summaryParts.push(commit.code === 0 ? `Committed on ${branch}.` : "Commit failed; no completion reported.");
        if (commit.code === 0) completedSteps.push("commit created");
        else {
          outstandingSteps.push("commit failed");
          verified = false;
        }
        if (stat.code === 0 && stat.stdout.trim()) summaryParts.push(`Diff stat: ${stat.stdout.trim().split("\n").slice(-1)[0]}`);
      }
    } else if (state.edited.size > 0) {
      summaryParts.push(`Commit not performed (${commitDecision.reason || (checks.length > 0 && !verified ? "unverified changes" : "scope disallows commit")}).`);
      if (!outstandingSteps.includes("commit pending")) outstandingSteps.push("commit pending");
    }

    if (finalText && state.edited.size === 0 && successfulTools > 0) summaryParts.push("Local investigation finished; model output was not uploaded.");
    const summary = summaryParts.join(" ") || "No verified repository action was completed.";
    if (leaseLost) {
      return { summary: "Lease lost before result; work stopped.", ok: false, completed: completedSteps, outstanding: ["lease lost"] };
    }
    return { summary, ok: successfulTools > 0 && failedTools.size === 0 && (state.edited.size === 0 || (checks.length > 0 && verified && !outstandingSteps.includes("commit failed") && !outstandingSteps.includes("commit pending"))), completed: completedSteps, outstanding: outstandingSteps };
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
      claimed = normalizeTask(claim.task);
      if (!claimed || claimed.status !== "running" || claimed.lease_owner !== owner || !Number.isSafeInteger(claimed.version) || claimed.version < 1) {
        throw new Error("Cloud did not return a valid ownership lease.");
      }
    } catch (error) {
      console.log(`[${task.task_id}] claim skipped: ${error instanceof Error ? error.message : "unavailable"}`);
      continue;
    }
    let result;
    try {
      result = await runTask(claimed, { owner, version: claimed.version });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Task failed.";
      await cloud("/api/local-agent", {
        method: "POST",
        body: JSON.stringify({ action: "result", taskId: claimed.task_id, owner, version: claimed.version, status: "failed", error: "Local execution failed; inspect private worker logs." }),
      }).catch((postError) => console.error(`Failure report rejected: ${postError instanceof Error ? postError.message : "request failed"}`));
      console.error(`[${task.task_id}] failed: ${message}`);
      continue;
    }
    try {
      const { summary, ok, outstanding } = result;
      await cloud("/api/local-agent", {
        method: "POST",
        body: JSON.stringify({ action: "result", taskId: claimed.task_id, owner, version: claimed.version, status: ok ? "done" : "failed", summary, outstanding }),
      });
      console.log(`[${task.task_id}] ${ok ? "done" : "failed"}: ${summary.slice(0, 120)}`);
    } catch (error) {
      console.error(`[${task.task_id}] result delivery failed; retaining task for lease recovery: ${error instanceof Error ? error.message : "request failed"}`);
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
      leased = normalizeTask(lease.task);
      if (!leased || leased.status !== "running" || leased.lease_owner !== owner || !Number.isSafeInteger(leased.version) || leased.version < 1) {
        throw new Error("Cloud did not return a valid recovery lease.");
      }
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
    let result;
    try {
      result = await runTask(leased, { resume, owner, version: leased.version });
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : "Recovery failed.";
      await cloud("/api/local-agent", { method: "POST", body: JSON.stringify({ action: "result", taskId: leased.task_id, owner, version: leased.version, status: "failed", error: "Recovery failed; inspect private worker logs." }) }).catch((postError) => console.error(`Recovery report rejected: ${postError instanceof Error ? postError.message : "request failed"}`));
      console.error(`[${leased.task_id}] recovery failed: ${message}`);
      continue;
    }
    try {
      await cloud("/api/local-agent", {
        method: "POST",
        body: JSON.stringify({ action: "result", taskId: leased.task_id, owner, version: leased.version, status: result.ok ? "done" : "failed", summary: `Recovered: ${result.summary}`, outstanding: result.outstanding }),
      });
      if (result.ok) recovered += 1;
      else failed += 1;
      console.log(`[${leased.task_id}] recovered: ${result.summary.slice(0, 120)}`);
    } catch (error) {
      failed += 1;
      console.error(`[${leased.task_id}] recovery result delivery failed; retaining task for lease recovery: ${error instanceof Error ? error.message : "request failed"}`);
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
      const state = JSON.parse(readFileSync(join(config.stateDir, "checkpoint.json"), "utf8"));
      console.log(`Recovery checkpoint loaded: task ${state.taskId} at step ${state.step}, ${(state.edited || []).length} file(s) edited.`);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      console.log("No recovery checkpoint found.");
    }
  }
  if (argv.includes("--selftest")) return selftest();
  assertConfigured();
  const connection = await cloud("/api/local-agent");
  if (!Array.isArray(connection.tasks)) throw new Error("Cloud did not return a valid task listing.");
  if (argv.includes("--check-connection")) {
    console.log("Cloud authentication succeeded; task listing verified. No tasks claimed.");
    return;
  }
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
      await recover();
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