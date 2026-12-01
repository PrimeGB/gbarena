// Private local development agent — configuration.
// Nothing here is sent to the cloud. Source-code processing stays on this PC.

export const config = {
  cloudUrl: process.env.CLOUD_URL || "https://gamebattles.app",
  token: process.env.LOCAL_AGENT_TOKEN || "",
  repoDir: process.env.REPO_DIR || "C:/Users/Kyle/OneDrive/Desktop/gbarena",
  ollamaUrl: process.env.OLLAMA_URL || "http://127.0.0.1:11434",
  model: process.env.OLLAMA_MODEL || "qwen2.5-coder:7b",
  branchPrefix: process.env.BRANCH_PREFIX || "gb-ai",
  mode: process.env.AGENT_MODE || "auto",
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
}