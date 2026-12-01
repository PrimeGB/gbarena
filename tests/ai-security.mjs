// Focused security tests for the AI agent hardening.
// Compiles the pure lib/aiTools/security.ts to CommonJS in a temp dir and asserts
// every previously identified exploit is blocked. No network, no DB, no secrets.
//
// Usage: node tests/ai-security.mjs

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const tmp = join(root, ".tmp-ai-test");

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (e) {
    failures += 1;
    console.error(`FAIL ${name} -> ${e instanceof Error ? e.message : "error"}`);
  }
}
function throws(name, fn) {
  check(name, () => {
    let threw = false;
    try {
      fn();
    } catch {
      threw = true;
    }
    if (!threw) throw new Error("expected throw, but returned");
  });
}
function eq(name, actual, expected) {
  check(name, () => {
    if (actual !== expected) throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  });
}

// Compile the pure module (no imports) to CJS.
const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");
execFileSync(process.execPath, [tscBin, "lib/aiTools/security.ts", "--outDir", ".tmp-ai-test", "--module", "commonjs", "--target", "es2020", "--skipLibCheck"], {
  cwd: root,
  stdio: "inherit",
});
const sec = require(join(tmp, "security.js"));

// 1. SSRF: blocked destinations (exact audit examples + encoded forms).
for (const url of [
  "http://127.0.0.1/",
  "http://127.1/",
  "http://0x7f000001/",
  "http://2130706433/",
  "http://0177.0.0.1/",
  "http://127.0.0.1./",
  "http://192.168.1.1/",
  "http://169.254.169.254/",
  "http://10.0.0.1/",
  "http://172.16.0.1/",
  "http://100.64.0.1/",
  "http://198.18.0.1/",
  "http://224.0.0.1/",
  "http://240.0.0.1/",
  "http://[::1]/",
  "http://[::]/",
  "http://[::ffff:192.168.0.1]/",
  "http://[::ffff:7f00:1]/",
  "http://[fe80::1]/",
  "http://[fc00::1]/",
  "http://[ff02::1]/",
  "http://[2001:db8::1]/",
  "http://[2002::1]/",
  "http://localhost/",
]) {
  throws(`SSRF blocks ${url}`, () => sec.assertPublicUrl(url));
}
for (const url of ["https://8.8.8.8/", "https://[2606:4700::1111]/"]) {
  check(`SSRF allows public IP literal ${url}`, () => sec.assertPublicUrl(url));
}
// Hostname syntax is allowed, but obvious local names still fail closed.
check("hostname syntax allows public", () => sec.assertUserUrl("https://example.com/"));
throws("hostname rejects localhost", () => sec.assertUserUrl("http://localhost/"));
throws("hostname rejects metadata", () => sec.assertUserUrl("http://metadata/"));
throws("hostname rejects private literal", () => sec.assertUserUrl("http://10.0.0.1/"));
// Fixed-host allowlist: exact host allowed, lookalikes rejected.
check("fixed host allows exact", () => sec.assertFixedUrl("https://api.vercel.com/v6/x", ["api.vercel.com"]));
throws("fixed host rejects other", () => sec.assertFixedUrl("https://evil.example/x", ["api.vercel.com"]));
throws("fixed host rejects subdomain", () => sec.assertFixedUrl("https://api.vercel.com.evil.example/x", ["api.vercel.com"]));

// 2. Secret redaction (Supabase, Discord, Vercel, Cloudflare, JWT, PEM, DB URL, Bearer).
for (const [name, sample] of [
  ["supabase publishable", "key=sb_publishable_ABC123def456"],
  ["supabase secret", "k=sbp_deadbeefcafe"],
  ["vercel", "token=vcp_1234567890abcdef"],
  ["discord", ["MTA5ODc2NTQzMzE0MTM5MzAyMjY", "GhIjkl", "abcdefghijklmnopqrstuvwxyz1234567890ABCD"].join(".")],
  ["cloudflare", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0"],
  ["jwt", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop"],
  ["pem", "-----BEGIN RSA PRIVATE KEY-----\nMIIEabc\n-----END RSA PRIVATE KEY-----"],
  ["postgres", "postgresql://user:pass@host:5432/db"],
  ["bearer", "Authorization: Bearer abcdef123456"],
]) {
  check(`redacts ${name}`, () => {
    const out = sec.redactSecrets(sample);
    if (out.includes(sample.replace(/^(key=|k=|token=|Authorization: Bearer )/, ""))) {
      throw new Error(`not redacted: ${out}`);
    }
    if (!out.includes("[redacted]")) throw new Error(`no marker: ${out}`);
  });
}
eq("redaction leaves plain text", sec.redactSecrets("hello world"), "hello world");
check("redacts error message", () => {
  const msg = "connect failed postgresql://u:p@h:5432/d token=vcp_abc123";
  const out = sec.redactSecrets(msg);
  if (out.includes("postgresql://") || out.includes("vcp_abc123")) throw new Error(`leaked: ${out}`);
  if (!out.includes("[redacted]")) throw new Error(`no marker: ${out}`);
});

// 3. Path guards (traversal, encoded, absolute, protected, secret files).
throws("path ../", () => sec.assertSafePath("../etc/passwd", { forWrite: true }));
throws("path encoded traversal", () => sec.assertSafePath("%2e%2e/secret", { forWrite: true }));
throws("path absolute", () => sec.assertSafePath("/etc/passwd", { forWrite: true }));
throws("path windows", () => sec.assertSafePath("C:\\Windows\\x", { forWrite: true }));
throws("path home", () => sec.assertSafePath("~/.ssh/id_rsa", { forWrite: true }));
throws("path dotenv", () => sec.assertSafePath(".env", { forWrite: false }));
throws("path protected write", () => sec.assertSafePath("lib/aiTools/registry.ts", { forWrite: true }));
throws("read .env", () => sec.assertSafePath(".env", { forWrite: false }));
throws("read credentials", () => sec.assertSafePath("config/credentials.json", { forWrite: false }));
throws("read id_rsa", () => sec.assertSafePath(".ssh/id_rsa", { forWrite: false }));
throws("read pem", () => sec.assertSafePath("server.pem", { forWrite: false }));
eq("path protected read ok", sec.assertSafePath("lib/aiTools/registry.ts", { forWrite: false }), "lib/aiTools/registry.ts");
eq("path normal", sec.assertSafePath("src/app.ts", { forWrite: true }), "src/app.ts");

// 4. Command guards (destructive, arbitrary code, git mutations, injection).
throws("cmd rm", () => sec.assertSafeCommand("rm -rf /"));
throws("cmd node", () => sec.assertSafeCommand("node x.js"));
throws("cmd npm run", () => sec.assertSafeCommand("npm run build"));
throws("cmd npx", () => sec.assertSafeCommand("npx tsc"));
throws("cmd git push", () => sec.assertSafeCommand("git push origin main"));
throws("cmd git add", () => sec.assertSafeCommand("git add -A"));
throws("cmd injection ;", () => sec.assertSafeCommand("ls; rm -rf /"));
throws("cmd substitution", () => sec.assertSafeCommand("echo $(whoami)"));
eq("cmd git status ok", sec.assertSafeCommand("git status"), "git status");
eq("cmd tsc ok", sec.assertSafeCommand("tsc --noEmit"), "tsc --noEmit");

// 5. Migration binds approval to actor; mutation tools disabled.
check("migration binds actor", () => {
  const sql = readFileSync(join(root, "supabase/migrations/20261130000000_ai_agent_control.sql"), "utf8");
  if (!/status = 'pending' and actor_id = p_actor/.test(sql)) throw new Error("approve not actor-bound");
});
check("all executor tools disabled", () => {
  const src = readFileSync(join(root, "lib/aiTools/adapters/executor.ts"), "utf8");
  const count = (src.match(/handler: disabled\("/g) || []).length;
  if (count < 8) throw new Error(`expected 8 disabled executor tools, got ${count}`);
  if (!/handler: disabled\("repo_read"\)/.test(src)) throw new Error("repo_read not disabled");
});

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${failures ? "FAILURES: " + failures : "All security checks passed."}`);
process.exit(failures ? 1 : 0);