/*
  Pure security helpers (no imports) so they can be unit-tested in isolation.
  Used by the HTTP adapter (SSRF), the executor adapter (path/command guards) and
  the registry (secret redaction). All functions are synchronous and side-effect free.
*/

/* ----------------------------- Secret redaction ---------------------------- */

const SECRET_VALUE: RegExp[] = [
  /postgres(?:ql)?:\/\/[^\s"']+/gi,
  /sb_publishable_[A-Za-z0-9_-]+/g,
  /sbp_[A-Za-z0-9]+/g,
  /vcp_[A-Za-z0-9]+/g,
  /\b[MN][A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}\b/g,
  /\b[A-Za-z0-9_-]{40}\b/g,
  /sk-[A-Za-z0-9_-]{8,}/g,
  /Bearer\s+[A-Za-z0-9._-]+/gi,
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b[0-9a-f]{32,}\b/gi,
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_VALUE) out = out.replace(pattern, "[redacted]");
  return out;
}

/* --------------------------------- IPv4/IPv6 -------------------------------- */

function parseIpv4(host: string): number | null {
  let h = host.toLowerCase();
  if (h.endsWith(".")) h = h.slice(0, -1);
  const parts = h.split(".");
  if (parts.length < 1 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const p of parts) {
    if (p === "") return null;
    let n: number;
    if (/^0x[0-9a-f]+$/i.test(p)) n = parseInt(p.slice(2), 16);
    else if (/^0[0-7]+$/.test(p)) n = parseInt(p.slice(1), 8);
    else if (/^\d+$/.test(p)) n = parseInt(p, 10);
    else return null;
    if (!Number.isFinite(n)) return null;
    nums.push(n);
  }
  let value: number;
  if (nums.length === 4) {
    if (nums.some((n) => n > 255)) return null;
    value = ((nums[0] * 256 + nums[1]) * 256 + nums[2]) * 256 + nums[3];
  } else if (nums.length === 3) {
    if (nums[0] > 255 || nums[1] > 255 || nums[2] > 0xffffff) return null;
    value = (nums[0] * 256 + nums[1]) * 65536 + nums[2];
  } else if (nums.length === 2) {
    if (nums[0] > 255 || nums[1] > 0xffffff) return null;
    value = nums[0] * 0x1000000 + nums[1];
  } else {
    if (nums[0] > 0xffffffff) return null;
    value = nums[0];
  }
  return value >>> 0;
}

function isBlockedV4(n: number): boolean {
  const a = (n >>> 24) & 255;
  const b = (n >>> 16) & 255;
  const c = (n >>> 8) & 255;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function expandV6(input: string): number[] | null {
  let h = input.toLowerCase();
  if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1);
  let ipv4tail: number | null = null;
  const idx = h.lastIndexOf(":");
  if (idx >= 0 && h.indexOf(".") > idx) {
    ipv4tail = parseIpv4(h.slice(idx + 1));
    if (ipv4tail === null) return null;
    h = h.slice(0, idx) + ":0:0";
  }
  const parts = h.split("::");
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const hasDouble = parts.length === 2;
  const fill = 8 - left.length - right.length;
  if (hasDouble) {
    if (fill < 0) return null;
  } else if (left.length !== 8) {
    return null;
  }
  const groups = [...left, ...Array(hasDouble ? fill : 0).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const bytes: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const v = parseInt(g, 16);
    bytes.push((v >> 8) & 255, v & 255);
  }
  if (ipv4tail !== null) {
    bytes[12] = (ipv4tail >>> 24) & 255;
    bytes[13] = (ipv4tail >>> 16) & 255;
    bytes[14] = (ipv4tail >>> 8) & 255;
    bytes[15] = ipv4tail & 255;
  }
  return bytes;
}

function isBlockedV6(bytes: number[]): boolean {
  if (bytes.every((b) => b === 0)) return true;
  if (bytes.slice(0, 15).every((b) => b === 0) && bytes[15] === 1) return true;
  // IPv4-mapped ::ffff:0:0/96
  if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
    const v4 = ((bytes[12] << 24) | (bytes[13] << 16) | (bytes[14] << 8) | bytes[15]) >>> 0;
    return isBlockedV4(v4);
  }
  if ((bytes[0] & 0xfe) === 0xfc) return true; // fc00::/7
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true; // fe80::/10
  if (bytes[0] === 0xff) return true; // ff00::/8
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) return true; // 64:ff9b::/96
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true; // 2001:db8::/32
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return true; // 2002::/16
  if (bytes[0] === 0x01 && bytes[1] === 0x00 && bytes.slice(2, 8).every((b) => b === 0)) return true; // 100::/64
  return false;
}

export function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h === "metadata" || h.endsWith(".metadata")) return true;
  const v4 = parseIpv4(h);
  if (v4 !== null) return isBlockedV4(v4);
  if (h.includes(":")) {
    const bytes = expandV6(h);
    return bytes ? isBlockedV6(bytes) : false;
  }
  return false;
}

export function assertPublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid URL.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http/https URLs are allowed.");
  const h = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLiteral = parseIpv4(h) !== null || h.includes(":");
  // Hostname fetching is disabled: only public IP literals are allowed. This
  // removes DNS-rebinding risk entirely (no hostname is ever resolved).
  if (!isLiteral) throw new Error("Hostname fetching is disabled; only public IP literals are allowed.");
  if (isBlockedHost(url.hostname)) throw new Error("Private network destinations are blocked.");
  return url;
}

/*
  Hostname-capable URL guard. This only validates syntax and obvious local
  names; the caller must resolve the hostname and validate every resolved IP
  before connecting (see fetchPublicText in adapters/http.ts).
*/
export function assertPublicHostname(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid URL.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http/https URLs are allowed.");
  if (url.username || url.password) throw new Error("Credentials in URLs are not allowed.");
  const h = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h === "metadata" || h.endsWith(".metadata")) {
    throw new Error("Private network destinations are blocked.");
  }
  if (parseIpv4(h) !== null || h.includes(":")) {
    if (isBlockedHost(url.hostname)) throw new Error("Private network destinations are blocked.");
  }
  return url;
}

// Alias used by user-controllable fetch paths (web_fetch).
export const assertUserUrl = assertPublicHostname;

export function assertFixedUrl(raw: string, allowHosts: string[]): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid URL.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http/https URLs are allowed.");
  const host = url.hostname.toLowerCase();
  if (!allowHosts.some((a) => a.toLowerCase() === host)) {
    throw new Error("Destination is not in the fixed-host allowlist.");
  }
  return url;
}

/* ------------------------------ Path / command ----------------------------- */

const SECRET_FILE = /(^|\/)\.env(\.|$)|\.pem$|\.key$|(^|\/)id_rsa$|(^|\/)credentials(\.|$)/i;

const PROTECTED_PATH = [
  /(^|\/)lib\/aiTools\//i,
  /(^|\/)app\/api\/ai\//i,
  /(^|\/)app\/api\/discord\//i,
  /(^|\/)supabase\/migrations\//i,
  /(^|\/)wrangler\.(jsonc|json|toml)$/i,
  /(^|\/)lib\/discord\.ts$/i,
  /(^|\/)lib\/supabase\.ts$/i,
  /(^|\/)middleware\.(ts|js)$/i,
];

const FORBIDDEN_COMMAND =
  /(^|[\s;&|(`$<>]|\b)(rm|rmdir|del|erase|mkfs|dd|shutdown|reboot|halt|poweroff|format|chmod|chown|chgrp|sudo|su|doas|eval|exec|source|curl|wget|nc|netcat|telnet|ssh|scp|rsync|base64|xxd|bash|sh|zsh|fish|powershell|pwsh|cmd|start|reg|regedit|systemctl|service|kill|pkill|killall|truncate|shred)(\b|$)/i;

// node/npm/npx/pnpm/yarn are intentionally excluded: they can run arbitrary code.
const ALLOWED_PROGRAM = /^(git|tsc|eslint|next|wrangler|cross-env)$/i;

const SHELL_META = /[;&|`$<>()\r\n]/;

const GIT_DANGER = /git\s+(add|commit|push|reset|clean|checkout|branch\s+-D|stash\s+drop)/i;

export function assertSafePath(raw: string, opts: { forWrite: boolean }): string {
  const path = String(raw ?? "").trim();
  if (!path || path.length > 500) throw new Error("Invalid path.");
  if (path.includes("\0")) throw new Error("Invalid path.");
  // Decode percent-encoding (twice) to catch encoded traversal.
  let decoded = path;
  for (let i = 0; i < 2; i += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  if (decoded.includes("\0")) throw new Error("Invalid path.");
  if (/^([a-zA-Z]:)?[\\/]/.test(decoded) || decoded.startsWith("~")) throw new Error("Absolute paths are not allowed.");
  const norm = decoded.replace(/\\/g, "/");
  const segments = norm.split("/").filter((s) => s.length > 0);
  if (segments.some((s) => /^[.\s]{2,}$/.test(s))) throw new Error("Parent traversal is not allowed.");
  if (SECRET_FILE.test(norm)) throw new Error("Credential/environment files are protected.");
  if (opts.forWrite && PROTECTED_PATH.some((re) => re.test(norm))) throw new Error("This path is protected from edits.");
  return segments.join("/");
}

export function assertSafeCommand(raw: string): string {
  const command = String(raw ?? "").trim();
  if (!command || command.length > 500) throw new Error("Invalid command.");
  if (SHELL_META.test(command)) throw new Error("Shell metacharacters are not allowed.");
  if (SECRET_FILE.test(command)) throw new Error("Commands referencing credential files are blocked.");
  if (GIT_DANGER.test(command)) throw new Error("That git operation is blocked; git mutation tools are disabled.");
  const program = command.split(/\s+/)[0] ?? "";
  if (!ALLOWED_PROGRAM.test(program)) throw new Error(`Program not allowed: ${program || "(none)"}.`);
  if (FORBIDDEN_COMMAND.test(command)) throw new Error("Command contains a blocked operation.");
  return command;
}

export function clampTimeout(raw: unknown, fallback = 120000): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(120000, Math.max(2000, Math.trunc(n)));
}