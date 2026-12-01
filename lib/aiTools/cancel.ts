/*
  Cooperative cancellation for in-flight agent runs. The web route stores a
  controller per run id; a cancel request aborts it. The registry observes the
  signal between iterations and each tool observes it during execution.
*/
const controllers = new Map<string, AbortController>();

export function createRunController(runId: string): AbortController {
  controllers.get(runId)?.abort();
  const controller = new AbortController();
  controllers.set(runId, controller);
  return controller;
}

export function cancelRun(runId: string): boolean {
  const controller = controllers.get(runId);
  if (!controller) return false;
  controller.abort();
  controllers.delete(runId);
  return true;
}

export function releaseRun(runId: string, expected?: AbortController): void {
  if (expected && controllers.get(runId) !== expected) return;
  controllers.delete(runId);
}