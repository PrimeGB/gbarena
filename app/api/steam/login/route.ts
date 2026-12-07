import { adminClient } from "@/lib/paypalServer";
import { createState, OPENID_NS, returnTo, stateCookie, stateMethod, STEAM_ENDPOINT } from "../state";

export async function POST(request: Request) {
  const requestUrl = new URL(request.url);
  const origin = requestUrl.origin;
  const fail = (error: string, status: number) =>
    Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
  if (requestUrl.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(requestUrl.hostname)) {
    return fail("insecure_origin", 403);
  }

  if (request.headers.get("origin") && request.headers.get("origin") !== origin) {
    return fail("invalid_origin", 403);
  }
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return fail("unauthorized", 401);

  try {
    const admin = adminClient();
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return fail("unauthorized", 401);
    const { state, cookie } = createState(data.user.id, origin);
    const { data: existing, error: lookupError } = await admin.from("gaming_identity_links")
      .select("status").eq("user_id", data.user.id).eq("provider", "steam").maybeSingle();
    if (lookupError) return fail("unavailable", 503);
    if (existing?.status === "verified") return fail("already_linked", 409);
    const pending = {
      user_id: data.user.id,
      provider: "steam",
      status: "pending",
      verified_account_id: null,
      verified_at: null,
      verification_expires_at: new Date(state.expires).toISOString(),
      verification_method: stateMethod(state.nonce),
    };
    // Never downgrade a link verified by a callback racing this initiation.
    const write = existing
      ? await admin.from("gaming_identity_links").update(pending)
        .eq("user_id", data.user.id).eq("provider", "steam").neq("status", "verified")
        .select("user_id").maybeSingle()
      : await admin.from("gaming_identity_links").insert(pending).select("user_id").single();
    if (write.error) return fail(write.error.code === "23505" ? "link_in_progress" : "unavailable",
      write.error.code === "23505" ? 409 : 503);
    if (!write.data) return fail("already_linked", 409);
    const params = new URLSearchParams({
      "openid.ns": OPENID_NS,
      "openid.mode": "checkid_setup",
      "openid.return_to": returnTo(origin, state.nonce),
      "openid.realm": origin,
      "openid.identity": "http://specs.openid.net/auth/2.0/identifier_select",
      "openid.claimed_id": "http://specs.openid.net/auth/2.0/identifier_select",
    });
    return Response.json({ url: `${STEAM_ENDPOINT}?${params}` }, {
      headers: { "Set-Cookie": stateCookie(origin, cookie), "Cache-Control": "no-store" },
    });
  } catch {
    console.error("Steam linking could not be started.");
    return fail("unavailable", 503);
  }
}

export async function DELETE(request: Request) {
  const url = new URL(request.url);
  const fail = (error: string, status: number) =>
    Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
  if (url.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return fail("insecure_origin", 403);
  if (request.headers.get("origin") && request.headers.get("origin") !== url.origin) return fail("invalid_origin", 403);
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return fail("unauthorized", 401);
  try {
    const admin = adminClient();
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return fail("unauthorized", 401);
    const { data: removed, error: removeError } = await admin.from("gaming_identity_links")
      .update({
        status: "expired",
        verified_account_id: null,
        verified_at: null,
        verification_method: null,
        verification_expires_at: null,
      })
      .eq("user_id", data.user.id).eq("provider", "steam").eq("status", "verified")
      .select("user_id").maybeSingle();
    if (removeError) return fail("unavailable", 503);
    if (!removed) return fail("not_linked", 409);
    return Response.json({ unlinked: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Steam unlinking could not be completed.");
    return fail("unavailable", 503);
  }
}
