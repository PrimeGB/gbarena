import { default as handler } from "./.open-next/worker.js";

type SchedulerEnv = {
  GATEWAY_INTERNAL_SECRET?: string;
};

type ScheduledController = {
  cron: string;
  scheduledTime: number;
};

type ExecutionContext = {
  waitUntil(promise: Promise<unknown>): void;
};

const worker = {
  fetch: handler.fetch,
  scheduled(_event: ScheduledController, env: SchedulerEnv, ctx: ExecutionContext) {
    const secret = env.GATEWAY_INTERNAL_SECRET?.trim();
    if (!secret || secret.length < 32) {
      throw new Error("The internal scheduler secret is not configured.");
    }

    ctx.waitUntil((async () => {
      const response = await handler.fetch(
        new Request("https://gbarena.internal/api/internal/ai-scheduler", {
          method: "POST",
          headers: { "x-gb-scheduler-secret": secret },
        }),
        env,
        ctx,
      );
      if (!response.ok) {
        throw new Error(`The scheduled GB-AI worker returned HTTP ${response.status}.`);
      }
      const result = await response.json() as { claimed?: number; succeeded?: number; failed?: number };
      console.info("gb_ai_scheduler_tick", {
        claimed: Number(result.claimed) || 0,
        succeeded: Number(result.succeeded) || 0,
        failed: Number(result.failed) || 0,
      });
    })());
  },
};

export default worker;
