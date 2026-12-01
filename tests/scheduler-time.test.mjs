import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const tmp = join(root, ".tmp-scheduler-test");
const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");

execFileSync(
  process.execPath,
  [tscBin, "lib/ai/schedulerTime.ts", "--outDir", ".tmp-scheduler-test", "--module", "commonjs", "--target", "es2020", "--skipLibCheck"],
  { cwd: root, stdio: "inherit" },
);

const { nextRunAt, validateTimezone } = require(join(tmp, "schedulerTime.js"));
const from = new Date("2026-01-01T00:00:00.000Z");
let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name} -> ${error instanceof Error ? error.message : "error"}`);
  }
}

check("interval minutes", () => {
  if (nextRunAt("every 15 minutes", from) !== "2026-01-01T00:15:00.000Z") throw new Error("bad interval");
});
check("daily fallback", () => {
  if (nextRunAt("daily", from) !== "2026-01-02T00:00:00.000Z") throw new Error("bad daily");
});
check("weekly", () => {
  if (nextRunAt("weekly", from) !== "2026-01-08T00:00:00.000Z") throw new Error("bad weekly");
});
check("cron interval", () => {
  if (nextRunAt("*/15 * * * *", from, "UTC") !== "2026-01-01T00:15:00.000Z") throw new Error("bad cron interval");
});
check("cron timezone winter", () => {
  if (nextRunAt("0 9 * * *", from, "America/New_York") !== "2026-01-01T14:00:00.000Z") throw new Error("bad winter cron");
});
check("cron timezone summer", () => {
  if (nextRunAt("0 9 * * *", new Date("2026-07-01T00:00:00.000Z"), "America/New_York") !== "2026-07-01T13:00:00.000Z") throw new Error("bad summer cron");
});
check("timezone valid", () => {
  if (validateTimezone("America/New_York") !== "America/New_York") throw new Error("bad zone");
});
check("timezone invalid", () => {
  let threw = false;
  try {
    validateTimezone("Not/AZone");
  } catch {
    threw = true;
  }
  if (!threw) throw new Error("expected throw");
});

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${failures ? "FAILURES: " + failures : "All scheduler checks passed."}`);
process.exit(failures ? 1 : 0);