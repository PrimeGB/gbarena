# GameBattles Private Local Agent

A separate development agent that runs on the Founder's Windows PC next to the
repository. It keeps **all source-code processing local** and exchanges only narrow
task records with the cloud AI Brain.

## What it does
- Reads and searches the real local repository.
- Inspects code before editing and edits complete files.
- Creates a development branch and commits to it when authorized.
- Runs TypeScript, ESLint and the test suite; reports results.
- Never pushes and never deploys.

## Requirements
- Node.js 18+.
- A local model runtime such as [Ollama](https://ollama.com) (not assumed installed).
  Any Ollama-compatible model works; set `OLLAMA_MODEL`.

## Configure (PowerShell)
```powershell
$env:LOCAL_AGENT_TOKEN = "<same token as the cloud LOCAL_AGENT_TOKEN>"
$env:CLOUD_URL = "https://gamebattles.app"
$env:REPO_DIR = "C:\Users\Kyle\OneDrive\Desktop\gbarena"
$env:OLLAMA_URL = "http://127.0.0.1:11434"
$env:OLLAMA_MODEL = "qwen2.5-coder:7b"
```

## Verify local tools (no cloud, no model needed)
```powershell
node index.mjs --selftest
```

## Run
```powershell
node index.mjs
```
It polls the cloud for pending tasks, claims one, plans with the local model,
edits locally, runs checks, commits to a `gb-ai-<task>` branch when the task
approval is `commit`/`auto`, and posts back a summary (no code, no diffs).

## Security boundaries
- The cloud token (`LOCAL_AGENT_TOKEN`) must match on both sides.
- `git push` and any deploy command are refused by the agent.
- Source code, file contents and diffs never leave this PC.
- The cloud task table stores only description, requirements, priority, scope,
  approval and status.