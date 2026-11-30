import { createRegistry, type ToolRegistry } from "./registry";
import { inspectorTools } from "./adapters/inspector";
import { memoryTools } from "./adapters/memory";
import { webTools } from "./adapters/web";
import { integrationTools } from "./adapters/integrations";
import { githubTools } from "./adapters/github";

/*
  Central registry assembly. Every adapter registers into one registry so the web
  and Discord surfaces expose identical tools, permissions and approval rules.
  Coding capability is provided by the real GitHub repository integration
  (repo_read / repo_search / repo_write / repo_open_pr), not a disabled executor.
*/
export function buildRegistry(): ToolRegistry {
  const registry = createRegistry();
  for (const tool of [
    ...inspectorTools(),
    ...memoryTools(),
    ...webTools(),
    ...integrationTools(),
    ...githubTools(),
  ]) {
    registry.register(tool);
  }
  return registry;
}

export { runAgent, createRegistry } from "./registry";
export { runAgentLoop } from "./agentLoop";
export { createApprovalStore } from "./approvals";
export { createRunController, cancelRun, releaseRun } from "./cancel";
export { buildContext, resolveIdentity, permissionsForRole } from "./server";
export * from "./types";