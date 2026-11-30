import type { ToolContext } from "../types";
import { assertFixedUrl, assertPublicUrl } from "../security";

export { assertPublicUrl, assertFixedUrl } from "../security";

export function envStr(env: Record<string, unknown>, key: string): string | null {
  const value = env[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/*
  Fetch with manual redirect handling. User-controllable callers get IP-literal
  only (assertPublicUrl); fixed-host integrations pass an exact allowHosts list
  (assertFixedUrl). Every hop is independently validated, so redirects cannot
  bypass the restriction. Hostnames are never resolved for user input.
*/
export async function fetchJson(
  ctx: ToolContext,
  url: string,
  init: RequestInit & { maxChars?: number } = {},
  opts: { allowHosts?: string[] } = {},
): Promise<unknown> {
  const { maxChars = 8000, ...rest } = init;
  const allowHosts = opts.allowHosts && opts.allowHosts.length > 0 ? opts.allowHosts : null;
  const validate = (raw: string): URL => (allowHosts ? assertFixedUrl(raw, allowHosts) : assertPublicUrl(raw));
  let current = validate(url);
  let response: Response | null = null;
  for (let hop = 0; hop < 4; hop += 1) {
    response = await fetch(current.toString(), {
      ...rest,
      redirect: "manual",
      signal: ctx.signal ?? AbortSignal.timeout(15000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) break;
      current = validate(new URL(location, current).toString());
      continue;
    }
    break;
  }
  if (!response || !response.ok) {
    throw new Error(`Upstream request failed (${response?.status ?? "no response"}).`);
  }
  const text = await response.text();
  const clipped = text.length > maxChars ? `${text.slice(0, maxChars)}…[truncated]` : text;
  try {
    return JSON.parse(clipped) as unknown;
  } catch {
    return { text: clipped };
  }
}