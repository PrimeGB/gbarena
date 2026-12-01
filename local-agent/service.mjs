import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync, appendFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

export function processLock(stateDir, name) {
  mkdirSync(stateDir, { recursive: true });
  const path = join(stateDir, `${name}.lock`);
  const nonce = randomUUID();
  if (existsSync(path)) {
    const original = readFileSync(path, "utf8");
    const previous = JSON.parse(original);
    if (!Number.isSafeInteger(previous.pid) || previous.pid < 1) throw new Error("Invalid process lock; operator review required.");
    let alive = true;
    try { process.kill(previous.pid, 0); } catch (error) {
      if (error.code !== "ESRCH") throw error;
      alive = false;
    }
    if (alive) throw new Error("A worker supervisor or process is already running.");
    if (readFileSync(path, "utf8") !== original) throw new Error("Process lock changed during recovery.");
    unlinkSync(path);
  }
  const fd = openSync(path, "wx", 0o600);
  writeFileSync(fd, JSON.stringify({ pid: process.pid, nonce }));
  return () => {
    closeSync(fd);
    if (existsSync(path) && JSON.parse(readFileSync(path, "utf8")).nonce === nonce) unlinkSync(path);
  };
}

export function workerEnvironment(settings, token, host = process.env) {
  if (!settings || !isAbsolute(settings.repoDir || "") || !isAbsolute(settings.stateDir || "") ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(settings.workerId || "") ||
      typeof token !== "string" || !token.trim()) throw new Error("Worker settings or the Windows user token are missing.");
  const env = {};
  for (const name of ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA"]) {
    if (host[name]) env[name] = host[name];
  }
  return { ...env, LOCAL_AGENT_TOKEN: token, REPO_DIR: settings.repoDir,
    LOCAL_AGENT_STATE_DIR: settings.stateDir, LOCAL_AGENT_WORKER_ID: settings.workerId,
    APPROVAL_FILE: join(settings.stateDir, "approvals.json"), APPROVAL_LOG: join(settings.stateDir, "approvals.log"),
    CLOUD_URL: "https://gamebattles.app", OLLAMA_URL: "http://127.0.0.1:11434",
    OLLAMA_MODEL: settings.model || "qwen2.5-coder:7b", AGENT_MODE: "manual",
    AUTONOMY_PROFILE: "research-proposals", POLL_MS: "15000", HEARTBEAT_MS: "30000" };
}

export function appendWorkerLog(path, text, maxBytes = 2 * 1024 * 1024) {
  if (existsSync(path) && statSync(path).size + Buffer.byteLength(text) > maxBytes) {
    const previous = `${path}.previous`;
    if (existsSync(previous)) unlinkSync(previous);
    renameSync(path, previous);
  }
  appendFileSync(path, text);
}

async function main() {
  const index = process.argv.indexOf("--config");
  if (index < 0 || !process.argv[index + 1]) throw new Error("--config must name the nonsecret worker settings file.");
  const settings = JSON.parse(readFileSync(resolve(process.argv[index + 1]), "utf8"));
  if (!isAbsolute(settings.stateDir || "")) throw new Error("An absolute state directory is required.");
  mkdirSync(settings.stateDir, { recursive: true });
  const stop = join(settings.stateDir, "stop.request");
  const restart = join(settings.stateDir, "restart.request");
  if (process.argv.includes("--stop") || process.argv.includes("--restart")) {
    writeFileSync(process.argv.includes("--stop") ? stop : restart, new Date().toISOString());
    console.log("Worker control request saved.");
    return;
  }
  if (process.argv.includes("--resume") && existsSync(stop)) unlinkSync(stop);
  if (existsSync(stop)) throw new Error("Worker is intentionally stopped; use --resume to enable it.");
  const release = processLock(settings.stateDir, "supervisor");
  const log = join(settings.stateDir, "worker.log");
  let stopping = false;
  const requestStop = () => { stopping = true; writeFileSync(stop, new Date().toISOString()); };
  process.on("SIGINT", requestStop);
  process.on("SIGTERM", requestStop);
  try {
    console.log("Persistent GameBattles research/proposals supervisor started.");
    let delay = 1000;
    while (!stopping && !existsSync(stop)) {
      const token = process.platform === "win32"
        ? execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
          "[Console]::Write([Environment]::GetEnvironmentVariable('LOCAL_AGENT_TOKEN','User'))"],
        { encoding: "utf8", windowsHide: true, timeout: 15000, maxBuffer: 8192 }).trim()
        : process.env.LOCAL_AGENT_TOKEN;
      const env = workerEnvironment(settings, token);
      const started = Date.now();
      const child = spawn(process.execPath, [fileURLToPath(new URL("./index.mjs", import.meta.url))], {
        env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      });
      let buffers = { stdout: "", stderr: "" };
      for (const stream of ["stdout", "stderr"]) child[stream].on("data", chunk => {
        buffers[stream] += chunk.toString();
        let boundary;
        while ((boundary = buffers[stream].indexOf("\n")) >= 0) {
          const line = buffers[stream].slice(0, boundary + 1);
          buffers[stream] = buffers[stream].slice(boundary + 1);
          appendWorkerLog(log, `${new Date().toISOString()} ${line.split(token).join("[REDACTED]")}`);
        }
        if (buffers[stream].length > 32768) buffers[stream] = "[oversized local log line omitted]\n";
      });
      const code = await new Promise((resolveExit, reject) => {
        child.once("error", reject);
        child.once("exit", resolveExit);
      });
      appendWorkerLog(log, `${new Date().toISOString()} Worker exited (${code}); supervisor checking restart policy.\n`);
      if (stopping || existsSync(stop)) break;
      delay = Date.now() - started > 60000 || code === 75 ? 1000 : Math.min(delay * 2, 60000);
      await sleep(delay);
    }
  } finally {
    process.off("SIGINT", requestStop);
    process.off("SIGTERM", requestStop);
    release();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
