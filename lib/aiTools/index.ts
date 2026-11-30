import { createRegistry, type ToolRegistry } from "./registry";
import { inspectorTools } from "./adapters/inspector";
import { memoryTools } from "./adapters/memory";
import { webTools } from "./adapters/web";
import { integrationTools } from "./adapters/integrations";
import { executorTools } from "./adapters/executor";

/*
  Central registry assembly. Every adapter registers into one registry so the web
  and Discord surfaces expose identical tools, permissions and approval rules.
*/
export function buildRegistry(): ToolRegistry {
  const registry = createRegistry();
  for (const tool of [
    ...inspectorTools(),
    ...memoryTools(),
    ...webTools(),
    ...integrationTools(),
    ...executorTools(),
  ]) {
    registry.register(tool);
  }
  return registry;
}

export { runAgent, createRegistry } from "./registry";
export { createApprovalStore } from "./approvals";
export { createRunController, cancelRun, releaseRun } from "./cancel";
export { buildContext, resolveIdentity, permissionsForRole } from "./server";
export * from "./types";