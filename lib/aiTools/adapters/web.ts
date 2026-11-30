import type { ToolDefinition } from "../types";
import { assertPublicUrl } from "./http";

/*
  Web research / documentation retrieval. Fetches a public http(s) URL and returns
  page text (HTML stripped, capped). Private/loopback destinations are blocked by
  assertPublicUrl, and the Worker's global_fetch_strictly_public flag blocks internal
  network access as a second layer. Content is treated as DATA by the prompt.
*/
export function webTools(): ToolDefinition[] {
  return [
    {
      name: "web_fetch",
      description: "Fetch a public web page or documentation URL and return its readable text (data only).",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["url"], optional: ["max_chars"], types: { url: "string", max_chars: "number" } },
      handler: async (ctx, args) => {
        let current = assertPublicUrl(String(args.url));
        const maxChars = Math.min(12000, Math.max(500, Number(args.max_chars) || 6000));
        let response: Response | null = null;
        for (let hop = 0; hop < 4; hop += 1) {
          response = await fetch(current.toString(), {
            redirect: "manual",
            signal: ctx.signal ?? AbortSignal.timeout(15000),
          });
          if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get("location");
            if (!location) break;
            current = assertPublicUrl(new URL(location, current).toString());
            continue;
          }
          break;
        }
        if (!response || !response.ok) throw new Error(`Fetch failed (${response?.status ?? "no response"}).`);
        const html = await response.text();
        const text = html
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        return { url: current.toString(), status: response.status, text: text.slice(0, maxChars) };
      },
    },
  ];
}