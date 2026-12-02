import { isAbsolute } from "node:path";

export function parseGeneratedTest(reply) {
  if (reply?.done !== true || typeof reply?.message?.content !== "string") {
    throw new Error("Cloud-local inference did not return a completed response.");
  }
  let generated;
  try { generated = JSON.parse(reply.message.content); }
  catch { throw new Error("Cloud-local inference returned invalid structured output."); }
  const content = generated?.content;
  if (typeof content !== "string" || content.length < 80 || content.length > 12000 ||
      !content.includes("../lib/localAgentResearch.mjs") ||
      !content.includes("researchProposal") || !content.includes("node:test")) {
    throw new Error("Generated test does not reference the required actual project behavior.");
  }
  return content;
}

export function sandboxArguments(workspace, path, mutation) {
  if (!isAbsolute(workspace) || /[,\r\n\0]/.test(workspace) ||
      path !== "tests/cloud-runner-acceptance.test.mjs" ||
      (mutation !== undefined && (!isAbsolute(mutation) || /[,\r\n\0]/.test(mutation)))) {
    throw new Error("Invalid isolated acceptance workspace or test path.");
  }
  return [
    "run", "--rm", "--pull=never", "--network=none", "--read-only",
    "--cap-drop=ALL", "--security-opt=no-new-privileges",
    "--user=1000:1000", "--pids-limit=128", "--memory=1g", "--cpus=2",
    "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=128m",
    "--tmpfs", "/workspace/.git:ro,nosuid,nodev,noexec,size=1m",
    "--mount", `type=bind,src=${workspace},dst=/workspace,readonly`,
    ...(mutation ? ["--mount", `type=bind,src=${mutation},dst=/workspace/lib/localAgentResearch.mjs,readonly`] : []),
    "--workdir=/workspace", "gb-cloud-acceptance:verified",
    "timeout", "60", "node", "--test", path,
  ];
}
