import type { ToolDefinition } from "../types";

/*
  Repository / terminal / git adapters — ALL DISABLED.

  A Cloudflare Worker has no filesystem or shell. These tools would delegate to an
  external executor (AGENT_EXECUTOR_URL/AGENT_EXECUTOR_TOKEN), but that executor is
  intentionally unconfigured and unverified. Every handler fails closed so no
  repository read, edit, command, or git mutation can occur until the executor
  independently proves workspace isolation, command allowlisting, secret-file
  exclusion and hard timeouts. Re-enable per-tool only after that verification.
*/
function disabled(name: string): ToolDefinition["handler"] {
  return async () => {
    throw new Error(`${name} is disabled pending external executor verification.`);
  };
}

export function executorTools(): ToolDefinition[] {
  return [
    {
      name: "repo_search",
      description: "Search the repository (disabled). Requires a verified external executor.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["query"], optional: ["glob"], types: { query: "string", glob: "string" } },
      handler: disabled("repo_search"),
    },
    {
      name: "repo_read",
      description: "Read a repository file (disabled). Requires a verified external executor.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["path"], optional: ["max_lines"], types: { path: "string", max_lines: "number" } },
      handler: disabled("repo_read"),
    },
    {
      name: "git_status",
      description: "Show git status (disabled). Requires a verified external executor.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: {},
      handler: disabled("git_status"),
    },
    {
      name: "git_diff",
      description: "Show git diff (disabled). Requires a verified external executor.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { optional: ["path"], types: { path: "string" } },
      handler: disabled("git_diff"),
    },
    {
      name: "repo_edit",
      description: "Apply a repository edit (disabled). Requires a verified external executor.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: { required: ["path", "old_string", "new_string"], types: { path: "string", old_string: "string", new_string: "string" } },
      handler: disabled("repo_edit"),
    },
    {
      name: "terminal_exec",
      description: "Run a command (disabled). Requires a verified external executor.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: { required: ["command"], optional: ["timeout_ms"], types: { command: "string", timeout_ms: "number" } },
      handler: disabled("terminal_exec"),
    },
    {
      name: "git_commit",
      description: "Stage and commit changes (disabled). Requires a verified external executor.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: { required: ["message"], optional: ["add_all"], types: { message: "string", add_all: "boolean" } },
      handler: disabled("git_commit"),
    },
    {
      name: "git_push",
      description: "Push commits (disabled). Requires a verified external executor.",
      risk: "deploy",
      approval: "founder_confirm",
      permission: "founder",
      args: { optional: ["remote", "branch"], types: { remote: "string", branch: "string" } },
      handler: disabled("git_push"),
    },
  ];
}