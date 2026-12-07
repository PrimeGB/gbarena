import { OPENID_NS, readState, returnTo, stateCookie, STATE_TTL_MS, STEAM_ENDPOINT } from "../state";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const redirect = (result: string, success = false) => new Response(null, {
    status: 302,
    headers: {
      Location: `${url.origin}/profile/edit?platform=pc&focus=gaming-account&${success ? "steam_name" : "steam_error"}=${encodeURIComponent(result)}`,
      "Set-Cookie": stateCookie(url.origin),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });

  try {
    const state = readState(request);
    if (!state || url.searchParams.get("state") !== state.nonce) return redirect("invalid_state");
    const params = url.searchParams;
    for (const key of new Set(params.keys())) {
      if (params.getAll(key).length !== 1) return redirect("invalid");
    }
    if (params.get("openid.mode") === "cancel") return redirect("cancelled");

    const steamId = params.get("openid.claimed_id")?.match(/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/)?.[1];
    const signed = (params.get("openid.signed") || "").split(",");
    const required = ["op_endpoint", "claimed_id", "identity", "return_to", "response_nonce", "assoc_handle"];
    const nonce = params.get("openid.response_nonce") || "";
    const nonceTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z.+$/.test(nonce)
      ? Date.parse(nonce.slice(0, 20)) : NaN;
    if (!steamId || params.get("openid.ns") !== OPENID_NS ||
        params.get("openid.mode") !== "id_res" ||
        params.get("openid.op_endpoint") !== STEAM_ENDPOINT ||
        params.get("openid.identity") !== params.get("openid.claimed_id") ||
        params.get("openid.return_to") !== returnTo(state.origin, state.nonce) ||
        !params.get("openid.assoc_handle") || !params.get("openid.sig") ||
        signed.some((field) => !/^[a-z_]+$/.test(field) || !params.has(`openid.${field}`)) ||
        new Set(signed).size !== signed.length || required.some((field) => !signed.includes(field)) ||
        !Number.isFinite(nonceTime) || nonceTime > Date.now() + 60_000 ||
        nonceTime < Date.now() - STATE_TTL_MS) return redirect("invalid");

    const verification = new URLSearchParams();
    for (const [key, value] of params) {
      if (key.startsWith("openid.")) verification.set(key, value);
    }
    verification.set("openid.mode", "check_authentication");
    const res = await fetch(STEAM_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: verification,
      signal: AbortSignal.timeout(6000),
      redirect: "error",
      cache: "no-store",
    });
    const text = await res.text();
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (!res.ok || lines.filter((line) => line === "is_valid:true").length !== 1 ||
        lines.some((line) => line.startsWith("is_valid:") && line !== "is_valid:true")) {
      return redirect("invalid");
    }
    if (state.expires <= Date.now()) return redirect("expired");
    const profile = await fetch(`https://steamcommunity.com/profiles/${steamId}?xml=1`, {
      signal: AbortSignal.timeout(4000), redirect: "error", cache: "no-store",
    });
    if (!profile.ok) return redirect("unavailable");
    const name = (await profile.text()).match(/<steamID><!\[CDATA\[(.*?)\]\]><\/steamID>/)?.[1]?.trim().slice(0, 40);
    if (!name || /^\d{17}$/.test(name)) return redirect("unavailable");
    return redirect(name, true);
  } catch {
    console.error("Steam verification could not be completed.");
    return redirect("unavailable");
  }
}
