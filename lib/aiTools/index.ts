import { createRegistry, type ToolRegistry } from "./registry";
import { inspectorTools } from "./adapters/inspector";
import { memoryTools } from "./adapters/memory";
import { webTools } from "./adapters/web";
import { integrationTools } from "./adapters/integrations";
import { discordNewsTools } from "./adapters/discord-news";
import { discordManagementTools } from "./adapters/discord-management";
import { localTools } from "./adapters/local";
import { specialistTools } from "./adapters/specialists";
import { projectTools } from "./adapters/project";
import { schedulerTools } from "./adapters/scheduler";

/*
  Central registry assembly (CLOUD AI BRAIN).

  The cloud brain never receives repository source, file contents, diffs or secrets.
  It handles conversations, planning, live site/DB inspection and development task
  coordination. Coding is delegated to the private local agent, which runs on the
  user's PC and keeps all source-code processing local. The cloud only exchanges
  narrow task records (description, requirements, priority, scope, approval, status)
  through the local coordination tools.
*/
export function buildRegistry(): ToolRegistry {
  const registry = createRegistry();
  for (const tool of [
    ...inspectorTools(),
    ...memoryTools(),
    ...webTools(),
    ...integrationTools(),
    ...discordNewsTools(),
    ...discordManagementTools(),
    ...localTools(),
    ...specialistTools(),
    ...projectTools(),
    ...schedulerTools(),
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
export { listSpecialistNames } from "./adapters/specialists";
export * from "./types";