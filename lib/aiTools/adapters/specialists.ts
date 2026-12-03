import type { ToolDefinition } from "../types";

/*
  Specialist delegation. The main agent can hand a focused sub-task to a
  specialist sub-agent that runs the same model + registry with a role-specific
  system prompt. Delegation is depth-capped to prevent runaway recursion. The
  main agent remains responsible for coordinating and delivering the final result.
*/

const SPECIALISTS: Record<string, string> = {
  software_engineering:
    "You are a senior software engineer. Investigate the repository with tools before editing. Make complete, coherent changes, run typecheck/lint/tests, fix failures, and report exactly what changed and what remains. Never claim success without tool evidence.",
  research:
    "You are a research specialist. Use web_search and web_fetch to gather current documentation and solutions. Compare approaches, cite what you verified, and summarize actionable findings as data.",
  operations:
    "You are a GameBattles operations specialist. Use the inspection tools to read live ladders, tournaments, matches, teams, profiles and site issues. Report concrete findings and recommended actions; do not invent data.",
  database:
    "You are a Supabase/Postgres specialist. Inspect schema and data via the available tools, reason about RLS/RPC implications, and propose precise, safe changes. Never execute production migrations without explicit approval.",
  qa:
    "You are a QA specialist. Design and run relevant checks, inspect failures, and report reproducible results. Distinguish verified passes from unverified claims.",
  architecture:
    "You are an architecture specialist. Read the existing structure, reason about trade-offs, and produce a concrete implementation plan with stages and risks. Do not rewrite working systems unnecessarily.",
};

export function listSpecialistNames(): string[] {
  return Object.keys(SPECIALISTS);
}

export function specialistTools(): ToolDefinition[] {
  return [
    {
      name: "delegate",
      description:
        "Delegate a focused sub-task to a specialist sub-agent (software_engineering, research, operations, database, qa, architecture). Returns the specialist's summary.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["specialist", "task"],
        types: { specialist: "string", task: "string" },
      },
      handler: async (ctx, args) => {
        const depth = Number((ctx.env as Record<string, unknown>).__gbai_depth ?? 0);
        if (depth >= 2) throw new Error("Maximum delegation depth reached.");
        const specialist = String(args.specialist).trim();
        const prompt = SPECIALISTS[specialist];
        if (!prompt) throw new Error(`Unknown specialist: ${specialist}`);
        const task = String(args.task).trim().slice(0, 4000);
        if (!task) throw new Error("A sub-task is required.");

        const [{ buildRegistry }, { runAgentLoop }, { createModelClient }] = await Promise.all([
          import("../index"),
          import("../agentLoop"),
          import("../../ai/model"),
        ]);
        const registry = buildRegistry();
        const model = createModelClient(ctx.env as Record<string, unknown>);
        const subCtx = {
          ...ctx,
          env: { ...(ctx.env as Record<string, unknown>), __gbai_depth: depth + 1 },
          runId: `${ctx.runId}-${specialist}`.slice(0, 64),
        };
        const { reply } = await runAgentLoop({
          model,
          messages: [
            { role: "system", content: prompt },
            { role: "user", content: task },
          ],
          registry,
          ctx: subCtx,
          maxIterations: 4,
        });
        return { specialist, summary: reply.slice(0, 4000) };
      },
    },
    {
      name: "specialist_panel",
      description:
        "Run a panel of specialists (default software_engineering, qa, architecture) on one task and return their combined findings for the main agent to reconcile.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: {
        required: ["task"],
        optional: ["specialists"],
        types: { task: "string", specialists: "string[]" },
      },
      handler: async (ctx, args) => {
        const depth = Number((ctx.env as Record<string, unknown>).__gbai_depth ?? 0);
        if (depth >= 2) throw new Error("Maximum delegation depth reached.");
        const task = String(args.task).trim().slice(0, 4000);
        if (!task) throw new Error("A task is required.");
        const requested = Array.isArray(args.specialists) ? (args.specialists as string[]).filter((s) => SPECIALISTS[s]) : [];
        const list = (requested.length > 0 ? requested : ["software_engineering", "qa", "architecture"]).slice(0, 4);

        const [{ buildRegistry }, { runAgentLoop }, { createModelClient }] = await Promise.all([
          import("../index"),
          import("../agentLoop"),
          import("../../ai/model"),
        ]);
        const model = createModelClient(ctx.env as Record<string, unknown>);
        const findings = await Promise.all(
          list.map(async (specialist) => {
            const registry = buildRegistry();
            const subCtx = {
              ...ctx,
              env: { ...(ctx.env as Record<string, unknown>), __gbai_depth: depth + 1 },
              runId: `${ctx.runId}-${specialist}`.slice(0, 64),
            };
            const { reply } = await runAgentLoop({
              model,
              messages: [
                { role: "system", content: SPECIALISTS[specialist] },
                { role: "user", content: task },
              ],
              registry,
              ctx: subCtx,
              maxIterations: 3,
            });
            return { specialist, findings: reply.slice(0, 2000) };
          }),
        );
        return { findings };
      },
    },
  ];
}