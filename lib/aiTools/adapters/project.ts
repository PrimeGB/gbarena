import type { SupabaseClient } from "@supabase/supabase-js";
import path from "node:path";
import type { ToolContext, ToolDefinition } from "../types";
import {
  projectArchitecture,
  projectGitHistory,
  projectStatus,
  readProjectFile,
  refreshProjectIndex,
  searchProjectIndex,
} from "../../ai/projectIndex";

function requireAdmin(ctx: ToolContext): SupabaseClient {
  if (!ctx.admin) throw new Error("Project index backend unavailable.");
  return ctx.admin;
}

export function projectTools(): ToolDefinition[] {
  return [
    {
      name: "project_index_refresh",
      description: "Scan the authorized GameBattles repository and refresh the searchable project index. Use after development changes.",
      risk: "write",
      approval: "none",
      permission: "staff_access",
      args: { optional: ["root"], types: { root: "string" } },
      handler: async (ctx, args) => {
        const root = typeof args.root === "string" && args.root.trim() ? args.root.trim() : process.cwd();
        if (path.resolve(root) !== path.resolve(process.cwd())) throw new Error("Only the authorized project root can be indexed.");
        return refreshProjectIndex(requireAdmin(ctx), process.cwd());
      },
    },
    {
      name: "project_search",
      description: "Search the indexed GameBattles repository by path or summary keyword.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["query"], optional: ["limit"], types: { query: "string", limit: "number" } },
      handler: async (ctx, args) => searchProjectIndex(requireAdmin(ctx), String(args.query), Number(args.limit) || 10),
    },
    {
      name: "project_read",
      description: "Read one authorized repository file from the project index. Secrets and environment files are blocked.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["path"], types: { path: "string" } },
      handler: async (ctx, args) => readProjectFile(process.cwd(), String(args.path)),
    },
    {
      name: "project_architecture",
      description: "Summarize the indexed repository by file kind and list representative entries.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: {},
      handler: async (ctx) => projectArchitecture(requireAdmin(ctx)),
    },
    {
      name: "project_status",
      description: "Report project index coverage and the last refresh time.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: {},
      handler: async (ctx) => projectStatus(requireAdmin(ctx)),
    },
    {
      name: "project_git_history",
      description: "Read recent Git commits from the authorized repository.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { optional: ["limit"], types: { limit: "number" } },
      handler: async (ctx, args) => projectGitHistory(process.cwd(), Number(args.limit) || 15),
    },
  ];
}