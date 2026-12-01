// Approval system for the private local agent.
//
// Rules (Founder-approved):
//   AUTO   (default): read/search, investigate, run allowlisted checks, create
//          branches, edit files on dev branches, report. No commit.
//   COMMIT: AUTO + commit to dev branches. Never push.
//   MANUAL: explicit Founder approval before every file modification and commit.
//   ALWAYS explicit Founder approval (never auto): open PRs, delete/destructive
//          changes, production DB/migrations, credential changes, permission or
//          security changes, git push, production deploy.
//
// Security:
//   - Cloud-generated approval fields are NEVER treated as human authorization.
//   - The agent cannot approve its own requests; only the authenticated `approve`
//     CLI (LOCAL_AGENT_TOKEN) grants approval.
//   - Approval is bound to the exact task, action and parameters, and to the task
//     version (taskHash). Any task change invalidates it.
//   - Every approval, rejection and execution result is logged.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.mjs";

const STORE = process.env.APPROVAL_FILE || join(config.repoDir, "local-agent", ".approvals.json");
const LOG = process.env.APPROVAL_LOG || join(config.repoDir, "local-agent", ".approvals.log");

export const ALWAYS_APPROVAL = [
  "pr", "delete", "destructive", "prod-db", "migration",
  "credentials", "permissions", "security", "push", "deploy",
];

export function hash(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 32);
}

export function paramsHash(params) {
  const stable = (value) => {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.keys(value).sort().map((k) => [k, stable(value[k])]));
    }
    return value;
  };
  return hash(JSON.stringify(stable(params || {})));
}

export function taskHash(task) {
  return hash(JSON.stringify({
    task_id: task.task_id,
    description: task.description,
    requirements: task.requirements || [],
    priority: task.priority,
    scope: task.scope,
  }));
}

function load() {
  if (!existsSync(STORE)) return { approvals: {} };
  try {
    return JSON.parse(readFileSync(STORE, "utf8"));
  } catch {
    return { approvals: {} };
  }
}

function save(store) {
  writeFileSync(STORE, JSON.stringify(store, null, 2), "utf8");
}

export function log(entry) {
  try {
    appendFileSync(LOG, `${new Date().toISOString()} ${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    /* logging must never break execution */
  }
}

function key(taskId, action, ph) {
  return `${taskId}:${action}:${ph}`;
}

// Founder-only grant (authenticated by LOCAL_AGENT_TOKEN).
export function grant({ taskId, action, params, taskHash: th, token }) {
  if (!token || token !== config.token) throw new Error("Unauthorized: invalid local agent token.");
  if (!taskId || !th) throw new Error("Task ID and task hash are required.");
  const ph = paramsHash(params);
  const store = load();
  store.approvals[key(taskId, action, ph)] = {
    taskId,
    action,
    paramsHash: ph,
    taskHash: th || null,
    status: "granted",
    grantedBy: "founder",
    grantedAt: new Date().toISOString(),
  };
  save(store);
  log({ event: "approval_granted", taskId, action, paramsHash: ph, taskHash: th || null });
  return { ok: true, key: key(taskId, action, ph) };
}

export function reject({ taskId, action, params, reason, token }) {
  if (!token || token !== config.token) throw new Error("Unauthorized: invalid local agent token.");
  const ph = paramsHash(params);
  const store = load();
  delete store.approvals[key(taskId, action, ph)];
  save(store);
  log({ event: "approval_rejected", taskId, action, paramsHash: ph, reason: reason || "rejected" });
  return { ok: true };
}

// Agent-side check. Never grants; only consumes a Founder grant.
export function check({ taskId, action, params, taskHash: th }) {
  const ph = paramsHash(params);
  const store = load();
  const rec = store.approvals[key(taskId, action, ph)];
  if (!rec || rec.status !== "granted") {
    log({ event: "approval_missing", taskId, action, paramsHash: ph });
    return { ok: false, reason: "no matching Founder approval" };
  }
  if (!rec.taskHash || !th || rec.taskHash !== th) {
    log({ event: "approval_invalidated", taskId, action, reason: "task changed after approval" });
    return { ok: false, reason: "task changed after approval; approval invalidated" };
  }
  rec.status = "consumed";
  rec.consumedAt = new Date().toISOString();
  save(store);
  log({ event: "approval_consumed", taskId, action, paramsHash: ph });
  return { ok: true };
}

// Authorization decision for a proposed action.
// `cloudApproval` is advisory only and never authorizes anything.
export function authorize({ task, action, params, taskHash: th, mode, cloudApproval }) {
  void cloudApproval; // explicitly ignored: cloud fields are not human authorization
  const m = String(mode || config.mode || "auto").toLowerCase();

  if (!["auto", "commit", "manual"].includes(m)) return { ok: false, reason: "Unknown approval mode." };

  if (ALWAYS_APPROVAL.includes(action)) {
    log({ event: "execution_refused", taskId: task.task_id, action, reason: "always requires explicit Founder approval" });
    return { ok: false, reason: `${action} always requires explicit Founder approval and is disabled in the local agent.` };
  }

  if (action === "commit") {
    if (m === "commit") return { ok: true };
    if (m === "manual") return check({ taskId: task.task_id, action, params, taskHash: th });
    log({ event: "execution_refused", taskId: task.task_id, action, reason: "auto mode cannot commit" });
    return { ok: false, reason: "AUTO mode cannot commit; use COMMIT mode or grant approval." };
  }

  if (action === "edit" || action === "write") {
    if (m === "auto" || m === "commit") return { ok: true };
    return check({ taskId: task.task_id, action, params, taskHash: th });
  }

  if (["read", "search", "checks", "branch", "report"].includes(action)) return { ok: true };
  return { ok: false, reason: "Unknown action." };
}

export function mode() {
  return String(config.mode || "auto").toLowerCase();
}