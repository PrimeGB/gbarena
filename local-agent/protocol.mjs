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
    scope: typeof raw.scope === "string" ? raw.scope : "read, edit, branch, checks, commit-to-dev",
    approval: ["auto", "commit", "manual"].includes(raw.approval) ? raw.approval : "manual",
    status: typeof raw.status === "string" ? raw.status : "pending",
  };
}

export function scopeAllows(scope, capability) {
  const s = String(scope).toLowerCase();
  if (capability === "push" || capability === "deploy") return false; // never allowed
  return s.includes(capability) || s.includes("all");
}