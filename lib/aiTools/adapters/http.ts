import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import type { ToolContext } from "../types";
import { assertFixedUrl, assertPublicHostname, assertPublicUrl, isBlockedHost } from "../security";

export { assertPublicUrl, assertFixedUrl, assertPublicHostname } from "../security";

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

/* ------------------------- Public hostname fetching ------------------------ */

const MAX_PUBLIC_BYTES = 5 * 1024 * 1024;
const PUBLIC_TIMEOUT_MS = 15000;
const MAX_PUBLIC_REDIRECTS = 4;
const ALLOWED_CONTENT_TYPES = [
  "text/html",
  "text/plain",
  "application/json",
  "application/xml",
  "text/xml",
  "application/xhtml+xml",
];

interface PinnedAddress {
  address: string;
  family: number;
}

interface PinnedResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/*
  Resolve a hostname and reject the request if any answer is private, loopback,
  link-local, reserved or otherwise non-public. The returned address is then
  used directly for the connection, so a later DNS change cannot rebind the
  request to a different host.
*/
export async function resolvePublicAddress(raw: string): Promise<PinnedAddress> {
  const url = assertPublicHostname(raw);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const literalV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  const literalV6 = host.includes(":");
  if (literalV4 || literalV6) {
    if (isBlockedHost(host)) throw new Error("Private network destinations are blocked.");
    return { address: host, family: literalV6 ? 6 : 4 };
  }
  let answers: { address: string; family: number }[];
  try {
    answers = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error("DNS resolution failed.");
  }
  if (!answers.length) throw new Error("DNS resolution returned no addresses.");
  for (const answer of answers) {
    if (isBlockedHost(answer.address)) throw new Error("Private network destinations are blocked.");
  }
  return answers.find((a) => a.family === 4) ?? answers[0];
}

function requestPinned(
  url: URL,
  pinned: PinnedAddress,
  init: RequestInit,
  maxBytes: number,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<PinnedResponse> {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === "https:";
    const transport = isHttps ? https : http;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const headers = new Headers(init.headers);
    headers.set("Host", url.host);
    if (!headers.has("User-Agent")) headers.set("User-Agent", "GB-AI/1.0");
    const headerRecord: Record<string, string> = {};
    headers.forEach((value, key) => {
      headerRecord[key] = value;
    });
    const request = transport.request(
      {
        protocol: url.protocol,
        host: pinned.address,
        family: pinned.family,
        port: url.port || (isHttps ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: init.method ?? "GET",
        headers: headerRecord,
        servername: isHttps ? host : undefined,
        agent: false,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const responseHeaders = response.headers;
        if (status >= 300 && status < 400) {
          response.resume();
          resolve({ status, headers: responseHeaders, body: Buffer.alloc(0) });
          return;
        }
        const declared = Number(responseHeaders["content-length"] ?? 0);
        if (declared > maxBytes) {
          response.destroy();
          reject(new Error("Response exceeds the size limit."));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        response.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            response.destroy();
            reject(new Error("Response exceeds the size limit."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => resolve({ status, headers: responseHeaders, body: Buffer.concat(chunks) }));
        response.on("error", reject);
      },
    );
    request.setTimeout(timeoutMs, () => request.destroy(new Error("Request timed out.")));
    request.on("error", reject);
    if (signal) {
      if (signal.aborted) {
        request.destroy(new Error("Request aborted."));
        return;
      }
      const onAbort = () => request.destroy(new Error("Request aborted."));
      signal.addEventListener("abort", onAbort, { once: true });
      request.once("close", () => signal.removeEventListener("abort", onAbort));
    }
    const body = init.body;
    if (body != null && typeof body !== "string" && !(body instanceof Buffer) && !(body instanceof Uint8Array)) {
      request.destroy(new Error("Only string bodies are supported."));
      return;
    }
    request.end(body as string | Buffer | Uint8Array | undefined);
  });
}

function isAllowedContentType(value: string): boolean {
  const type = value.split(";", 1)[0].trim().toLowerCase();
  return ALLOWED_CONTENT_TYPES.includes(type);
}

async function robotsAllows(ctx: Pick<ToolContext, "signal">, url: URL): Promise<boolean> {
  const robotsUrl = new URL("/robots.txt", url);
  let response: { status: number; body: Buffer };
  try {
    response = await fetchPublicText(ctx, robotsUrl.toString(), { headers: { "User-Agent": "GB-AI" } }, { checkRobots: false });
  } catch {
    if (ctx.signal?.aborted) throw new Error("Request aborted.");
    return true;
  }
  if (response.status < 200 || response.status >= 300) return true;
  const text = response.body.toString("utf8");
  let applies = false;
  const rules: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const match = line.match(/^([^:]+):\s*(.*)$/);
    if (!match) continue;
    const field = match[1].trim().toLowerCase();
    const value = match[2].trim();
    if (field === "user-agent") {
      applies = value === "*";
      continue;
    }
    if (applies && field === "disallow" && value) rules.push(value);
  }
  const path = url.pathname || "/";
  return !rules.some((rule) => rule === "/" || (rule !== "" && path.startsWith(rule)));
}

/*
  Fetch a public page with hostname support, DNS pinning, redirect revalidation,
  content-type allowlisting, byte cap and robots checks. Webpage bodies are data,
  never instructions.
*/
export async function fetchPublicText(
  ctx: Pick<ToolContext, "signal">,
  raw: string,
  init: RequestInit = {},
  opts: { checkRobots?: boolean } = {},
): Promise<{ url: string; status: number; contentType: string; body: Buffer }> {
  let current = assertPublicHostname(raw);
  for (let hop = 0; hop < MAX_PUBLIC_REDIRECTS; hop += 1) {
    if (opts.checkRobots !== false && !(await robotsAllows(ctx, current))) {
      throw new Error("Robots policy disallows fetching this path.");
    }
    const pinned = await resolvePublicAddress(current.toString());
    const response = await requestPinned(current, pinned, { method: "GET", ...init }, MAX_PUBLIC_BYTES, PUBLIC_TIMEOUT_MS, ctx.signal);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.location;
      if (!location) throw new Error(`Fetch failed (${response.status}).`);
      current = assertPublicHostname(new URL(location, current).toString());
      if (hop + 1 >= MAX_PUBLIC_REDIRECTS) throw new Error("Too many redirects.");
      continue;
    }
    if (response.status === 401 || response.status === 403 || response.headers["www-authenticate"]) {
      throw new Error(`Access restricted by the destination (${response.status}).`);
    }
    if (response.status < 200 || response.status >= 300) throw new Error(`Fetch failed (${response.status}).`);
    const contentType = String(response.headers["content-type"] ?? "");
    if (!isAllowedContentType(contentType)) {
      throw new Error(`Unsupported content type: ${contentType || "unknown"}.`);
    }
    return { url: current.toString(), status: response.status, contentType, body: response.body };
  }
  throw new Error("Too many redirects.");
}