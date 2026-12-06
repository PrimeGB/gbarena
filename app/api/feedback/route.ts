import { createClient } from "@supabase/supabase-js";
import { bugAreas, bugBrowsers, bugDevices } from "../../../lib/feedbackOptions";

type FeedbackPayload = {
  type?: unknown;
  title?: unknown;
  details?: unknown;
  area?: unknown;
  device?: unknown;
  browser?: unknown;
};

function validOption(value: unknown, options: readonly string[]) {
  return typeof value === "string" && options.includes(value);
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 8_000) {
    return Response.json({ error: "Submission is too large." }, { status: 413 });
  }

  let payload: FeedbackPayload;
  try {
    payload = (await request.json()) as FeedbackPayload;
  } catch {
    return Response.json({ error: "Invalid submission." }, { status: 400 });
  }

  const type =
    payload.type === "Suggestion" || payload.type === "Bug Report"
      ? payload.type
      : null;
  const title = typeof payload.title === "string" ? payload.title.trim() : "";
  const details = typeof payload.details === "string" ? payload.details.trim() : "";
  const hasBugArea = type === "Bug Report" && payload.area !== undefined;
  if (hasBugArea && (
    !validOption(payload.area, bugAreas) ||
    (payload.device !== undefined && payload.device !== "" && !validOption(payload.device, bugDevices)) ||
    (payload.browser !== undefined && payload.browser !== "" && !validOption(payload.browser, bugBrowsers))
  )) {
    return Response.json({ error: "Choose a valid bug report area, device, and browser." }, { status: 400 });
  }
  const context = hasBugArea
    ? [
        `Area: ${payload.area}`,
        ...(payload.device ? [`Device: ${payload.device}`] : []),
        ...(payload.browser ? [`Browser: ${payload.browser}`] : []),
      ].join("\n")
    : "";
  const storedDetails = context ? `${context}\n\n${details}` : details;
  if (
    !type ||
    title.length < 4 ||
    title.length > 160 ||
    details.length < 10 ||
    storedDetails.length > 5000
  ) {
    return Response.json(
      { error: "Enter a title and details within the allowed length." },
      { status: 400 }
    );
  }

  const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return Response.json({ error: "Sign in to submit feedback." }, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    console.error("Feedback submission is not configured: Supabase settings are missing.");
    return Response.json({ error: "Feedback submissions are unavailable." }, { status: 503 });
  }
  const client = createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await client.auth.getUser(token);
  if (userError || !userData.user) {
    return Response.json({ error: "Sign in to submit feedback." }, { status: 401 });
  }
  const { error: inboxError } = await client.rpc("gb_submit_community_feedback", {
    p_type: type,
    p_title: title,
    p_details: storedDetails,
  });
  if (inboxError) {
    console.error("Feedback submission failed:", inboxError.message);
    return Response.json({ error: inboxError.message }, { status: 400 });
  }

  return Response.json({ ok: true });
}
