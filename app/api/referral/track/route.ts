import { createClient } from "@supabase/supabase-js";
import { sanitizeToken, type ReferralEventType } from "../../../../lib/referral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EVENT_TYPES: ReferralEventType[] = ["visit", "discord_click", "registration"];

// Aggregate-only referral event sink. Stores no user ids, emails, IPs, or
// user agents. Always answers 200 so tracking can never break UX; if the
// referral_events table is not available yet (migration pending), the
// event is counted as not stored instead of erroring.
export async function POST(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const text = await req.text();
    if (!text || text.length > 2048) {
      return Response.json({ ok: true, stored: false }, { headers });
    }
    const body = JSON.parse(text) as Record<string, unknown>;
    const type = body.type;
    if (typeof type !== "string" || !EVENT_TYPES.includes(type as ReferralEventType)) {
      return Response.json({ ok: true, stored: false }, { headers });
    }

    const row = {
      event_type: type,
      source: sanitizeToken(body.source, 128),
      medium: sanitizeToken(body.medium),
      campaign: sanitizeToken(body.campaign),
      referrer_host: sanitizeToken(body.referrerHost, 128),
      landing_path:
        typeof body.path === "string" && /^\/[a-z0-9/_.\-]{0,119}$/i.test(body.path)
          ? body.path
          : null,
    };

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const key = serviceKey || anonKey;
    if (!url || !key) {
      return Response.json({ ok: true, stored: false }, { headers });
    }

    const supabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await supabase.from("referral_events").insert([row]);
    if (error) {
      console.error("referral_events insert failed:", error.message);
      return Response.json({ ok: true, stored: false }, { headers });
    }
    return Response.json({ ok: true, stored: true }, { headers });
  } catch {
    return Response.json({ ok: true, stored: false }, { headers });
  }
}
