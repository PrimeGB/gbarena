import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const STEAM_ENDPOINT = "https://steamcommunity.com/openid/login";
export const OPENID_NS = "http://specs.openid.net/auth/2.0";
export const STATE_TTL_MS = 10 * 60 * 1000;

type LinkState = { userId: string; nonce: string; origin: string; expires: number };

function signature(payload: string) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Steam linking is not configured");
  return createHmac("sha256", secret).update(`steam-link-v1:${payload}`).digest("base64url");
}

export function createState(userId: string, origin: string) {
  const state: LinkState = {
    userId,
    nonce: randomBytes(32).toString("base64url"),
    origin,
    expires: Date.now() + STATE_TTL_MS,
  };
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
  return { state, cookie: `${payload}.${signature(payload)}` };
}

export function readState(request: Request, allowExpired = false): LinkState | null {
  const origin = new URL(request.url).origin;
  const cookies = (request.headers.get("cookie") || "").split(";").map((part) => part.trim());
  const matches = cookies.filter((part) => part.startsWith(`${cookieName(origin)}=`));
  if (matches.length !== 1) return null;
  const value = matches[0].slice(cookieName(origin).length + 1);
  if (value.length > 2048) return null;
  const [payload, supplied, extra] = value.split(".");
  if (!payload || !supplied || extra || !/^[\w-]{43}$/.test(supplied)) return null;
  const expected = signature(payload);
  if (supplied.length !== expected.length ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return null;
  try {
    const state = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as LinkState;
    if (!/^[a-f0-9-]{36}$/i.test(state.userId) || !/^[\w-]{43}$/.test(state.nonce) ||
        state.origin !== origin || !Number.isSafeInteger(state.expires) ||
        (!allowExpired && state.expires <= Date.now()) ||
        state.expires > Date.now() + STATE_TTL_MS) return null;
    return state;
  } catch {
    return null;
  }
}

function cookieName(origin: string) {
  return origin.startsWith("https:") ? "__Host-steam-link" : "steam-link";
}

export function stateCookie(origin: string, value = "") {
  return `${cookieName(origin)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${value ? STATE_TTL_MS / 1000 : 0}${origin.startsWith("https:") ? "; Secure" : ""}`;
}

export function stateMethod(nonce: string, processing = false) {
  return `steam_openid_${processing ? "processing" : "pending"}:${createHash("sha256").update(nonce).digest("hex")}`;
}

export function returnTo(origin: string, nonce: string) {
  return `${origin}/api/steam/callback?state=${nonce}`;
}
