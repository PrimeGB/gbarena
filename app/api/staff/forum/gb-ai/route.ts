import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 25000;

function failure(error: string, status: number) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

function runtimeEnv(): Record<string, unknown> {
  try {
    const context = getCloudflareContext();
    return { ...process.env, ...(context.env as unknown as Record<string, unknown>) };
  } catch {
    return process.env;
  }
}

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization || !/^Bearer [\w.-]+$/.test(authorization)) {
    return failure("Sign in to manage GB-Staff forum posts.", 401);
  }

  const env = runtimeEnv();
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (typeof url !== "string" || typeof anonKey !== "string" || typeof serviceKey !== "string" ||
      !url || !anonKey || !serviceKey) {
    console.error("GB-Staff forum attribution is missing server configuration.");
    return failure("GB-Staff forum posting is unavailable.", 503);
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const token = authorization.slice(7);
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  const user = userData.user;
  if (userError || !user) return failure("Your session expired. Sign in again.", 401);

  const [staffAccess, portal] = await Promise.all([
    userClient.rpc("has_staff_permission", { permission_key: "staff_access" }),
    userClient.rpc("staff_has_portal_access"),
  ]);
  if (staffAccess.error || portal.error) {
    console.error("GB-Staff forum authorization lookup failed.");
    return failure("Staff access could not be checked.", 503);
  }
  if (staffAccess.data !== true || portal.data !== true) {
    return failure("GB-Staff forum posting is available only to authorized staff.", 403);
  }

  let body: string;
  try {
    body = await readBody(request);
  } catch (error) {
    if (error instanceof RangeError) return failure("The forum request is too large.", 413);
    console.error("GB-Staff forum request body could not be read.");
    return failure("The forum request could not be read.", 400);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return failure("The forum request must be valid JSON.", 400);
  }
  if (!isRecord(payload)) return failure("The forum request is invalid.", 400);

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  if (payload.action === "label_reply") {
    if (!Number.isSafeInteger(payload.replyId) || Number(payload.replyId) < 1) {
      return failure("Choose a valid reply to label.", 400);
    }
    const { data, error } = await admin.from("forum_replies")
      .update({ author: "GB-Staff" })
      .eq("id", payload.replyId)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();
    if (error) {
      console.error("GB-Staff reply attribution could not be updated.", error.code || "unknown");
      return failure("Reply attribution could not be updated.", 503);
    }
    if (!data) return failure("Only your own reply can be attributed to GB-Staff.", 404);
    return Response.json({ updated: true, replyId: data.id }, { headers: { "Cache-Control": "no-store" } });
  }

  if (payload.action !== "create_reply" || !Number.isSafeInteger(payload.postId) ||
      Number(payload.postId) < 1 || typeof payload.message !== "string" ||
      !payload.message.trim() || payload.message.trim().length > 20000) {
    return failure("Provide a valid thread and reply message.", 400);
  }

  const { data: inserted, error: insertError } = await userClient.from("forum_replies")
    .insert([{ post_id: payload.postId, message: payload.message.trim() }])
    .select("id")
    .single();
  if (insertError || !inserted) {
    console.error("GB-Staff forum reply could not be inserted.", insertError?.code || "unknown");
    return failure("The reply could not be posted. The thread may be locked or unavailable.", 400);
  }

  const { data: attributed, error: attributionError } = await admin.from("forum_replies")
    .update({ author: "GB-Staff" })
    .eq("id", inserted.id)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();
  if (attributionError || !attributed) {
    console.error("GB-Staff reply was posted but attribution failed.", attributionError?.code || "unknown");
    return Response.json(
      { error: "The reply was posted, but GB-Staff attribution failed. Do not retry this message.", posted: true, replyId: inserted.id },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  return Response.json(
    { posted: true, replyId: attributed.id, author: "GB-Staff" },
    { headers: { "Cache-Control": "no-store" } },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function readBody(request: Request) {
  if (Number(request.headers.get("content-length") || 0) > MAX_BODY_BYTES) throw new RangeError();
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RangeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
