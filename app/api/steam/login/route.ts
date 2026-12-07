import { adminClient } from "@/lib/paypalServer";
import { createState, OPENID_NS, returnTo, stateCookie, STEAM_ENDPOINT } from "../state";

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
