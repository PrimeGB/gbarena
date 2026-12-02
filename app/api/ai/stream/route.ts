import { createClient } from "@supabase/supabase-js";
import { createOpenAI } from "@ai-sdk/openai";
import { streamText } from "ai";
import { buildAiSystemPrompt } from "@/lib/aiPrompt";
import { buildContext, resolveIdentity } from "@/lib/aiTools";
import { buildAiSdkTools } from "@/lib/ai/ai-tools";
import { runtimeModel } from "@/lib/ai/workspace";
import { getModelConfig } from "@/lib/ai/model";

/*
  Optional AI SDK streaming endpoint.

  Uses the same registry, identity and approval gates as /api/ai. Configure with
  OPENAI_API_KEY + AI_MODEL, or point AI_BASE_URL at a local OpenAI-compatible
  server (Ollama: http://127.0.0.1:11434/v1, AI_API_KEY=ollama).
*/

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 16384;

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (!request.headers.get("content-length") || contentLength > MAX_BODY_BYTES) {
    return Response.json({ error: "Request is too large." }, { status: 413 });
  }

  let payload: { message?: unknown; messages?: unknown };
  try {
    payload = JSON.parse(await request.text()) as typeof payload;
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const message = typeof payload.message === "string" ? payload.message.trim() : "";
  if (!message || message.length > 4000) {
    return Response.json({ error: "Enter a message between 1 and 4000 characters." }, { status: 400 });
  }

  const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1];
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

  let selected: Awaited<ReturnType<typeof runtimeModel>>;
  try { selected = await runtimeModel(client, process.env); }
  catch {
    console.error("GB-AI streaming: shared settings could not be loaded.");
    return Response.json({ error: "Shared AI settings are unavailable." }, { status: 503 });
  }
  if (selected.blocked) return Response.json({ error: selected.blocked }, { status: 503 });
  const config = getModelConfig(selected.env);
  if (!config.configured || !config.apiKey || !["openai","openrouter"].includes(config.provider)) {
    return Response.json({ error: "This optional SDK stream requires an OpenAI-compatible shared provider. Use the main GB-AI chat for other providers." }, { status: 503 });
  }

  const provider = createOpenAI({ apiKey: config.apiKey, baseURL: config.baseUrl });
  const { registry, ctx } = buildContext({
    identity,
    admin,
    env: selected.env,
    runId: crypto.randomUUID(),
    audit: () => {},
  });
  ctx.signal = request.signal;

  const result = streamText({
    model: provider(config.model),
    system: buildAiSystemPrompt("", undefined),
    messages: [{ role: "user", content: message }],
    tools: buildAiSdkTools(registry, ctx),
    abortSignal: request.signal,
  });
  return result.toTextStreamResponse();
}