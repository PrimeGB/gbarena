// Narrow cloud<->local task protocol.
// Only these fields cross the boundary. No source code, file contents or diffs.

export const TASK_FIELDS = [
  "task_id",
  "description",
  "requirements",
  "priority",
  "scope",
  "approval",
  "status",
  "plan",
  "specialist_findings",
  "completed_steps",
  "outstanding_steps",
  "checkpoints",
  "recovery_count",
  "checkpoint_count",
  "version",
  "lease_owner",
  "lease_expires_at",
  "last_checkpoint_at",
];

export function normalizeTask(raw) {
  if (!raw || typeof raw !== "object") return null;
  const taskId = typeof raw.task_id === "string" ? raw.task_id : null;
  const description = typeof raw.description === "string" ? raw.description : null;
  if (!taskId || !description) return null;
  return {
    task_id: taskId,
    description,
    requirements: Array.isArray(raw.requirements) ? raw.requirements.filter((r) => typeof r === "string") : [],
    priority: ["low", "normal", "high", "urgent"].includes(raw.priority) ? raw.priority : "normal",
    scope: typeof raw.scope === "string" ? raw.scope : "",
    approval: ["auto", "commit", "manual"].includes(raw.approval) ? raw.approval : "manual",
    status: typeof raw.status === "string" ? raw.status : "pending",
    plan: typeof raw.plan === "string" ? raw.plan : null,
    specialist_findings: Array.isArray(raw.specialist_findings) ? raw.specialist_findings.filter((r) => typeof r === "string") : [],
    completed_steps: Array.isArray(raw.completed_steps) ? raw.completed_steps.filter((r) => typeof r === "string") : [],
    outstanding_steps: Array.isArray(raw.outstanding_steps) ? raw.outstanding_steps.filter((r) => typeof r === "string") : [],
    checkpoints: Array.isArray(raw.checkpoints) ? raw.checkpoints : [],
    recovery_count: Number.isFinite(raw.recovery_count) ? raw.recovery_count : 0,
    checkpoint_count: Number.isFinite(raw.checkpoint_count) ? raw.checkpoint_count : 0,
    version: Number.isFinite(raw.version) ? raw.version : 0,
    lease_owner: typeof raw.lease_owner === "string" ? raw.lease_owner : null,
    lease_expires_at: typeof raw.lease_expires_at === "string" ? raw.lease_expires_at : null,
    last_checkpoint_at: typeof raw.last_checkpoint_at === "string" ? raw.last_checkpoint_at : null,
  };
}

export function scopeAllows(scope, capability) {
  const allowed = new Set(["read", "edit", "branch", "checks", "commit", "build", "review"]);
  if (!allowed.has(capability)) return false;
  const tokens = String(scope || "").toLowerCase().split(/[\s,]+/).filter(Boolean);
  return tokens.includes(capability) || (capability === "commit" && tokens.includes("commit-to-dev"));
}