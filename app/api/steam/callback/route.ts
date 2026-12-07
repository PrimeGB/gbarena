import { adminClient } from "@/lib/paypalServer";
import { OPENID_NS, readState, returnTo, stateCookie, stateMethod, STATE_TTL_MS, STEAM_ENDPOINT } from "../state";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const redirect = (result: string, success = false) => new Response(null, {
    status: 302,
    headers: {
      Location: `${url.origin}/profile/edit?platform=pc&${success ? "steam_link" : "steam_error"}=${result}`,
      "Set-Cookie": stateCookie(url.origin),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });

  try {
    const state = readState(request, true);
    if (!state || url.searchParams.get("state") !== state.nonce) return redirect("invalid_state");
    const params = url.searchParams;
    for (const key of new Set(params.keys())) {
      if (params.getAll(key).length !== 1) return redirect("invalid");
    }
    const admin = adminClient();
    const expire = async (processing = false) => {
      const { error } = await admin.from("gaming_identity_links").update({ status: "expired" })
        .eq("user_id", state.userId).eq("provider", "steam")
        .eq("status", processing ? "failed" : "pending")
        .eq("verification_method", stateMethod(state.nonce, processing))
        .lte("verification_expires_at", new Date().toISOString()).select("user_id").maybeSingle();
      return redirect(error ? "unavailable" : "expired_or_replayed");
    };
    if (state.expires <= Date.now()) return await expire();
    // Claim once before contacting Steam; even concurrent callbacks cannot reuse a state.
    const { data: claimed, error: claimError } = await admin.from("gaming_identity_links")
      .update({ status: "failed", verification_method: stateMethod(state.nonce, true) })
      .eq("user_id", state.userId).eq("provider", "steam").eq("status", "pending")
      .eq("verification_method", stateMethod(state.nonce))
      .gt("verification_expires_at", new Date().toISOString()).select("user_id").maybeSingle();
    if (claimError) return redirect("unavailable");
    if (!claimed) return await expire();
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
    if (state.expires <= Date.now()) return await expire(true);
    const { data: saved, error: saveError } = await admin.from("gaming_identity_links").update({
      status: "verified",
      verified_account_id: steamId,
      verified_at: new Date().toISOString(),
      verification_method: "steam_openid",
      verification_expires_at: null,
    }).eq("user_id", state.userId).eq("provider", "steam").eq("status", "failed")
      .eq("verification_method", stateMethod(state.nonce, true))
      .gt("verification_expires_at", new Date().toISOString()).select("user_id").maybeSingle();
    if (saveError) return redirect(saveError.code === "23505" ? "account_already_linked" : "unavailable");
    if (!saved) return await expire(true);
    return redirect("verified", true);
  } catch {
    console.error("Steam verification could not be completed.");
    return redirect("unavailable");
  }
}
