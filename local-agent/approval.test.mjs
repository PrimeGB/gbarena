// Approval system tests. Run: node local-agent/approval.test.mjs
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".gb-approval-"));
process.env.APPROVAL_FILE = join(dir, ".approvals.json");
process.env.APPROVAL_LOG = join(dir, ".approvals.log");
process.env.LOCAL_AGENT_TOKEN = "secret-token";
process.env.AGENT_MODE = "auto";

const { authorize, grant, reject, taskHash, paramsHash } = await import("./approval.mjs");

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

const task = { task_id: "t1", description: "do work", requirements: [], priority: "normal", scope: "read, edit, branch, checks, commit-to-dev" };
const th = taskHash(task);
const editParams = { path: "app/x.ts" };

check("AUTO allows edit", () => {
  const d = authorize({ task, action: "edit", params: editParams, taskHash: th, mode: "auto", cloudApproval: "auto" });
  if (!d.ok) throw new Error(d.reason);
});
check("AUTO refuses commit", () => {
  const d = authorize({ task, action: "commit", params: {}, taskHash: th, mode: "auto" });
  if (d.ok) throw new Error("commit should be refused in auto");
});
check("COMMIT allows commit", () => {
  const d = authorize({ task, action: "commit", params: {}, taskHash: th, mode: "commit" });
  if (!d.ok) throw new Error(d.reason);
});
check("MANUAL refuses edit without approval", () => {
  const d = authorize({ task, action: "edit", params: editParams, taskHash: th, mode: "manual", cloudApproval: "auto" });
  if (d.ok) throw new Error("manual edit must require approval");
});
check("cloud approval field never authorizes", () => {
  const d = authorize({ task, action: "edit", params: editParams, taskHash: th, mode: "manual", cloudApproval: "auto" });
  if (d.ok) throw new Error("cloud field must be ignored");
});
check("grant requires valid token", () => {
  let threw = false;
  try {
    grant({ taskId: "t1", action: "edit", params: editParams, taskHash: th, token: "wrong" });
  } catch {
    threw = true;
  }
  if (!threw) throw new Error("grant with wrong token must throw");
});
check("MANUAL allows edit after Founder grant", () => {
  grant({ taskId: "t1", action: "edit", params: editParams, taskHash: th, token: "secret-token" });
  const d = authorize({ task, action: "edit", params: editParams, taskHash: th, mode: "manual" });
  if (!d.ok) throw new Error(d.reason);
});
check("approval is consumed (one use)", () => {
  const d = authorize({ task, action: "edit", params: editParams, taskHash: th, mode: "manual" });
  if (d.ok) throw new Error("second use must be refused");
});
check("task change invalidates approval", () => {
  grant({ taskId: "t2", action: "edit", params: editParams, taskHash: "hashA", token: "secret-token" });
  const changed = { ...task, task_id: "t2", description: "changed" };
  const d = authorize({ task: changed, action: "edit", params: editParams, taskHash: "hashB", mode: "manual" });
  if (d.ok) throw new Error("changed task must invalidate approval");
});
check("always-approval action refused in every mode", () => {
  for (const mode of ["auto", "commit", "manual"]) {
    const d = authorize({ task, action: "push", params: {}, taskHash: th, mode });
    if (d.ok) throw new Error(`push must be refused in ${mode}`);
  }
});
check("params are bound (different params need new approval)", () => {
  const d = authorize({ task, action: "edit", params: { path: "other.ts" }, taskHash: th, mode: "manual" });
  if (d.ok) throw new Error("different params must not reuse approval");
});
check("log records approvals and refusals", () => {
  if (!existsSync(process.env.APPROVAL_LOG)) throw new Error("no log file");
  const text = readFileSync(process.env.APPROVAL_LOG, "utf8");
  if (!text.includes("approval_granted") || !text.includes("execution_refused")) throw new Error("missing log entries");
});
check("paramsHash is stable", () => {
  if (paramsHash({ a: 1, b: 2 }) !== paramsHash({ b: 2, a: 1 })) throw new Error("unstable hash");
  if (paramsHash({ a: "x|b=1" }) === paramsHash({ a: "x", b: 1 })) throw new Error("ambiguous parameter encoding");
  if (paramsHash({ a: { x: 1, y: 2 } }) !== paramsHash({ a: { y: 2, x: 1 } })) throw new Error("nested hash unstable");
});
check("unknown action and mode fail closed", () => {
  if (authorize({ task, action: "destroy", mode: "auto" }).ok) throw new Error("unknown action allowed");
  if (authorize({ task, action: "read", mode: "invalid" }).ok) throw new Error("unknown mode allowed");
});
check("missing task hashes cannot authorize", () => {
  let threw = false;
  try { grant({ taskId: "t1", action: "edit", params: editParams, token: "secret-token" }); } catch { threw = true; }
  if (!threw) throw new Error("unbound grant allowed");
  grant({ taskId: "t1", action: "edit", params: editParams, taskHash: th, token: "secret-token" });
  if (authorize({ task, action: "edit", params: editParams, mode: "manual" }).ok) throw new Error("missing task hash accepted");
});
check("rejection revokes a matching grant", () => {
  reject({ taskId: "t1", action: "edit", params: editParams, token: "secret-token" });
  if (authorize({ task, action: "edit", params: editParams, taskHash: th, mode: "manual" }).ok) throw new Error("rejected grant remained valid");
});

rmSync(dir, { recursive: true, force: true });
if (failures > 0) {
  console.error(`\n${failures} approval check(s) failed.`);
  process.exit(1);
}
console.log("\nAll approval checks passed.");