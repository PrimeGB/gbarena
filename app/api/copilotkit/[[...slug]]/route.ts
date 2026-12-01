import { createClient } from "@supabase/supabase-js";
import { CopilotRuntime, OpenAIAdapter, copilotRuntimeNextJSAppRouterEndpoint } from "@copilotkit/runtime";
import OpenAI from "openai";
import { buildContext, resolveIdentity, type ArgSchema } from "@/lib/aiTools";

/*
  CopilotKit runtime endpoint.

  Authentication and authorization are identical to /api/ai: the Supabase bearer
  token resolves the authoritative account, and only staff with staff_access may
  use the copilot. Tools are the same permission-gated ToolRegistry definitions;
  every invocation still runs through registry.invoke (permission -> approval ->
  validation -> timeout -> sanitization -> audit).
*/

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 1024 * 1024;

function bearer(request: Request): string | null {
  return (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
}

function actionParameters(schema: ArgSchema) {
  const required = new Set(schema.required ?? []);
  return [...required, ...(schema.optional ?? [])].map((name) => ({
    name,
    type: schema.types?.[name] ?? "string",
    description: "",
    ...(required.has(name) ? {} : { required: false }),
  }));
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_BODY_BYTES) {
    return Response.json({ error: "Request is too large." }, { status: 413 });
  }

  const token = bearer(request);
  if (!token) return Response.json({ error: "Sign in to use GB-AI." }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return Response.json({ error: "GB-AI is unavailable." }, { status: 503 });

  const client = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const admin = serviceKey ? createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;

  const { data: userData, error: userError } = await client.auth.getUser(token);
  const user = userData.user;
  if (userError || !user) return Response.json({ error: "Sign in to use GB-AI." }, { status: 401 });

  const identity = await resolveIdentity({ admin, userClient: client, userId: user.id, source: "web" });
  if (!identity.isStaff) return Response.json({ error: "GB-AI is limited to staff." }, { status: 403 });

  const apiKey = process.env.OPENAI_API_KEY || process.env.AI_API_KEY;
  const modelName = process.env.AI_MODEL || "gpt-4o-mini";
  if (!apiKey) return Response.json({ error: "GB-AI is not configured. Set OPENAI_API_KEY or AI_API_KEY." }, { status: 503 });

  const { registry, ctx } = buildContext({
    identity,
    admin,
    env: process.env,
    runId: crypto.randomUUID(),
    audit: () => {},
  });
  ctx.signal = request.signal;

  const actions = registry.definitions().map((def) => ({
    name: def.name,
    description: def.description,
    parameters: actionParameters(def.args),
    handler: async (args: Record<string, unknown>) => {
      const result = await registry.invoke(def.name, args, ctx);
      if (!result.ok) throw new Error(result.error ?? `${def.name} failed.`);
      return result.summary;
    },
  }));

  const runtime = new CopilotRuntime({ actions: actions as never });
  const serviceAdapter = new OpenAIAdapter({
    openai: new OpenAI({ apiKey, baseURL: process.env.AI_BASE_URL }),
    model: modelName,
  });
  const endpoint = copilotRuntimeNextJSAppRouterEndpoint({
    runtime,
    serviceAdapter,
    endpoint: "/api/copilotkit",
  });

  try {
    return await endpoint.handleRequest(request);
  } catch (error) {
    console.error("CopilotKit runtime failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "GB-AI could not complete that. Please try again later." }, { status: 500 });
  }
}