import type { ToolDefinition } from "../types";
import { assertPublicUrl } from "./http";

/*
  Research tools. web_fetch reads a public page; web_search queries a search API
  (Tavily by default). Private/loopback destinations are blocked. Content is DATA.
  Required env for search: SEARCH_API_KEY (optional SEARCH_BASE).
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
          response = await fetch(current.toString(), { redirect: "manual", signal: ctx.signal ?? AbortSignal.timeout(15000) });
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
    {
      name: "web_search",
      description: "Search the web for current documentation, errors and solutions. Returns titles, URLs and snippets (data only).",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["query"], optional: ["max_results"], types: { query: "string", max_results: "number" } },
      handler: async (ctx, args) => {
        const env = ctx.env as Record<string, unknown>;
        const apiKey = typeof env.SEARCH_API_KEY === "string" ? env.SEARCH_API_KEY.trim() : "";
        if (!apiKey) {
          throw new Error("Web search is not configured. Set SEARCH_API_KEY (Tavily) to enable web_search.");
        }
        const base = typeof env.SEARCH_BASE === "string" && env.SEARCH_BASE.trim() ? env.SEARCH_BASE.trim() : "https://api.tavily.com";
        const maxResults = Math.min(10, Math.max(1, Number(args.max_results) || 5));
        const response = await fetch(`${base}/search`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ api_key: apiKey, query: String(args.query).slice(0, 500), max_results: maxResults, include_answer: false }),
          signal: ctx.signal ?? AbortSignal.timeout(20000),
        });
        if (!response.ok) throw new Error(`Web search failed (${response.status}).`);
        const data = (await response.json()) as { results?: { title: string; url: string; content: string }[] };
        return { query: String(args.query), results: (data.results ?? []).map((r) => ({ title: r.title, url: r.url, snippet: String(r.content).slice(0, 500) })) };
      },
    },
  ];
}