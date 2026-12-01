// Private local development agent — configuration.
// Nothing here is sent to the cloud. Source-code processing stays on this PC.
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const config = {
  cloudUrl: process.env.CLOUD_URL || "https://gamebattles.app",
  token: process.env.LOCAL_AGENT_TOKEN || "",
  repoDir: process.env.REPO_DIR || "",
  stateDir: process.env.LOCAL_AGENT_STATE_DIR || join(homedir(), ".gbarena-agent"),
  ollamaUrl: process.env.OLLAMA_URL || "http://127.0.0.1:11434",
  model: process.env.OLLAMA_MODEL || "qwen2.5-coder:7b",
  branchPrefix: process.env.BRANCH_PREFIX || "gb-ai",
  mode: process.env.AGENT_MODE || "auto",
  autonomyProfile: process.env.AUTONOMY_PROFILE || "",
  workerId: process.env.LOCAL_AGENT_WORKER_ID || "",
  pollMs: Number(process.env.POLL_MS || 15000),
  maxSteps: Number(process.env.MAX_STEPS || 10),
  maxFixRounds: Number(process.env.MAX_FIX_ROUNDS || 3),
  maxReviewRounds: Number(process.env.MAX_REVIEW_ROUNDS || 2),
  heartbeatMs: Number(process.env.HEARTBEAT_MS || 60000),
};

export function assertConfigured() {
  if (!config.token) {
    throw new Error("LOCAL_AGENT_TOKEN is required (must match the cloud LOCAL_AGENT_TOKEN).");
  }
  if (!config.repoDir) throw new Error("REPO_DIR must identify a dedicated GameBattles workspace.");
  if (config.autonomyProfile && config.autonomyProfile !== "research-proposals") throw new Error("Unknown autonomy profile.");
  if (config.autonomyProfile && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(config.workerId)) {
    throw new Error("A stable LOCAL_AGENT_WORKER_ID is required for continuous research.");
  }
  if (!Number.isSafeInteger(config.pollMs) || config.pollMs < 1000 ||
      !Number.isSafeInteger(config.heartbeatMs) || config.heartbeatMs < 1000) throw new Error("Invalid polling or heartbeat interval.");
  const statePath = relative(resolve(config.repoDir), resolve(config.stateDir));
  if (!statePath || (!statePath.startsWith(`..${sep}`) && !isAbsolute(statePath))) {
    throw new Error("LOCAL_AGENT_STATE_DIR must be outside the development checkout.");
  }
  const cloud = new URL(config.cloudUrl);
  if (cloud.protocol !== "https:" && !(cloud.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(cloud.hostname))) {
    throw new Error("CLOUD_URL must use HTTPS (except loopback test servers).");
  }
}