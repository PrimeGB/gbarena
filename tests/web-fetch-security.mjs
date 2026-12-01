import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const tmp = join(root, ".tmp-web-test");
const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");

execFileSync(
  process.execPath,
  [
    tscBin,
    "lib/aiTools/security.ts",
    "lib/aiTools/adapters/http.ts",
    "--outDir",
    ".tmp-web-test",
    "--rootDir",
    "lib/aiTools",
    "--module",
    "commonjs",
    "--target",
    "es2020",
    "--skipLibCheck",
    "--esModuleInterop",
  ],
  { cwd: root, stdio: "inherit" },
);

const { fetchPublicText, resolvePublicAddress } = require(join(tmp, "adapters/http.js"));
const ctx = { signal: AbortSignal.timeout(30000) };

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name} -> ${error instanceof Error ? error.message : "error"}`);
  }
}

await check("DNS rejects loopback literal", async () => {
  await resolvePublicAddress("http://127.0.0.1/").then(
    () => {
      throw new Error("expected rejection");
    },
    (error) => {
      if (!/Private network/.test(error.message)) throw error;
    },
  );
});

await check("DNS rejects private literal", async () => {
  await resolvePublicAddress("http://10.0.0.1/").then(
    () => {
      throw new Error("expected rejection");
    },
    (error) => {
      if (!/Private network/.test(error.message)) throw error;
    },
  );
});

await check("DNS rejects private hostname answer", async () => {
  await resolvePublicAddress("http://169.254.169.254.nip.io/").then(
    () => {
      throw new Error("expected rejection");
    },
    (error) => {
      if (!/Private network|DNS resolution/.test(error.message)) throw error;
    },
  );
});

await check("DNS resolves public hostname", async () => {
  const pinned = await resolvePublicAddress("https://example.com/");
  if (!pinned.address || ![4, 6].includes(pinned.family)) throw new Error("no public address");
});

await check("fetch public documentation page", async () => {
  const result = await fetchPublicText(ctx, "https://example.com/", {}, { checkRobots: true });
  if (result.status !== 200) throw new Error(`status ${result.status}`);
  if (!/Example Domain/.test(result.body.toString("utf8"))) throw new Error("unexpected body");
});

await check("fetch second independent public source", async () => {
  const result = await fetchPublicText(ctx, "https://www.iana.org/help/example-domains", {}, { checkRobots: true });
  if (result.status !== 200) throw new Error(`status ${result.status}`);
});

await check("fetch rejects private network URL", async () => {
  await fetchPublicText(ctx, "http://127.0.0.1/", {}, { checkRobots: false }).then(
    () => {
      throw new Error("expected rejection");
    },
    (error) => {
      if (!/Private network/.test(error.message)) throw error;
    },
  );
});

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${failures ? "FAILURES: " + failures : "All public fetch checks passed."}`);
process.exit(failures ? 1 : 0);