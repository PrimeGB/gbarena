import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { ArgSchema, ArgType, ToolContext } from "../aiTools/types";
import type { ToolRegistry } from "../aiTools/registry";

/*
  AI SDK adapter for the GameBattles tool registry.

  The registry remains the single source of truth for permission checks, approvals,
  argument validation, timeouts, sanitization and audit. This file only exposes the
  same tools to the Vercel AI SDK (`streamText`/`generateText`) with Zod schemas.
*/

function zodFor(type: ArgType | undefined): z.ZodTypeAny {
  switch (type) {
    case "number":
      return z.number();
    case "boolean":
      return z.boolean();
    case "string[]":
      return z.array(z.string());
    case "object":
      return z.record(z.string(), z.unknown());
    case "string":
    default:
      return z.string();
  }
}

export function argSchemaToZod(schema: ArgSchema): z.ZodTypeAny {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const key of schema.required ?? []) shape[key] = zodFor(schema.types?.[key]);
  for (const key of schema.optional ?? []) shape[key] = zodFor(schema.types?.[key]).optional();
  return z.object(shape);
}

export function buildToolSpecs(registry: ToolRegistry) {
  return registry.specs();
}

export function buildAiSdkTools(registry: ToolRegistry, ctx: ToolContext): ToolSet {
  const tools: ToolSet = {};
  for (const def of registry.definitions()) {
    tools[def.name] = tool({
      description: def.description,
      inputSchema: argSchemaToZod(def.args) as never,
      execute: async (args: Record<string, unknown>) => {
        const result = await registry.invoke(def.name, args, ctx);
        if (!result.ok) throw new Error(result.error ?? `${def.name} failed.`);
        return result.summary;
      },
    }) as ToolSet[string];
  }
  return tools;
}