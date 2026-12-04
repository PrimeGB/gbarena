import { createClient } from "@supabase/supabase-js";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET(request: Request) {
  const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return Response.json({ error: "Sign in to view notification settings." }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return Response.json({ error: "Notification settings are unavailable." }, { status: 503 });
  }

  const client = createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await client.auth.getUser(token);
  if (userError || !userData.user) {
    return Response.json({ error: "Sign in to view notification settings." }, { status: 401 });
  }

  // Check if user is the Founder (username='prime', role='owner')
  const { data: profile } = await client.from("profiles").select("username, role").eq("id", userData.user.id).maybeSingle();
  if (!profile || profile.username?.toLowerCase() !== "prime" || profile.role !== "owner") {
    return Response.json({ error: "Only the Founder can access these settings." }, { status: 403 });
  }

  const { data: settings, error } = await client.rpc("gb_get_founder_notifications");
  if (error) {
    console.error("Failed to get Founder notification settings:", error.message);
    return Response.json({ error: "Failed to retrieve settings." }, { status: 500 });
  }

  return Response.json({ settings });
}

export async function POST(request: Request) {
  const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return Response.json({ error: "Sign in to update notification settings." }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return Response.json({ error: "Notification settings are unavailable." }, { status: 503 });
  }

  const client = createClient(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await client.auth.getUser(token);
  if (userError || !userData.user) {
    return Response.json({ error: "Sign in to update notification settings." }, { status: 401 });
  }

  // Check if user is the Founder
  const { data: profile } = await client.from("profiles").select("username, role").eq("id", userData.user.id).maybeSingle();
  if (!profile || profile.username?.toLowerCase() !== "prime" || profile.role !== "owner") {
    return Response.json({ error: "Only the Founder can update these settings." }, { status: 403 });
  }

  let payload: {
    notify_all?: boolean;
    notify_requests?: boolean;
    notify_reports?: boolean;
    notify_staff_actions?: boolean;
    notify_community?: boolean;
  };

  try {
    payload = (await request.json()) as typeof payload;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { error } = await client.rpc("gb_update_founder_notifications", {
    p_notify_all: payload.notify_all,
    p_notify_requests: payload.notify_requests,
    p_notify_reports: payload.notify_reports,
    p_notify_staff_actions: payload.notify_staff_actions,
    p_notify_community: payload.notify_community,
  });

  if (error) {
    console.error("Failed to update Founder notification settings:", error.message);
    return Response.json({ error: error.message }, { status: 400 });
  }

  return Response.json({ ok: true });
}