# Private local agent: security

## Isolated cloud acceptance

The `GB-AI isolated cloud acceptance` GitHub workflow runs only for this public
repository on a standard Ubuntu runner. It uses pinned actions and container
images, runs Qwen 2.5 Coder inside that runner, creates a real project regression
test, and executes it without network access or production credentials.
Both always-accept and always-reject implementation mutations must fail the
generated test, preventing an empty passing test from satisfying acceptance.
It does not grant write access to GitHub, publish commits, deploy, or replace
the existing task worker. Check its actual run result before claiming cloud
execution has been verified.

## Continuous research and proposals

`node local-agent/service.mjs --config C:\path\worker.json` supervises the
read-only worker, restarts failures with bounded backoff and retrieves the
existing `LOCAL_AGENT_TOKEN` directly from the Windows user environment on each
restart. The settings file contains only `repoDir`, `stateDir`, a stable UUID
`workerId`, and optionally `model`; never put credentials in it. The launcher
passes a minimal environment, not production keys or Node injection hooks.

Apply `20261201233000_continuous_research_worker.sql` before activation. Cloud
heartbeats fence concurrent sessions for the same worker identity. An atomic,
service-role-only scheduler creates at most three investigations per UTC day,
at least eight hours apart, with at most one unfinished autonomous investigation.
The worker processes only exact `read` scopes and cannot edit files, run
commands, branch, commit, push or deploy, even with an approval grant.

Investigations use the local model to read sanitized project source and retrieve
an allowlisted official reference through the cloud's existing public-DNS,
robots, redirect, size and timeout protections. The cloud token is never sent
to the destination. Only validated path/line/category/reference metadata is
published as an **unverified proposal requiring Founder approval**; private
model prose and source stay local. These are review suggestions, not confirmed
bugs or automatically applied fixes. General internet search still requires
a configured search provider; this worker does not claim that search is connected.

Founder chat can use `local_agent_status` for actual cloud heartbeat freshness
and `local_list_tasks` / `local_task_status` for saved proposals. A heartbeat
older than two minutes is offline, regardless of the previous state.
`worker-status.json` and bounded local logs are kept outside the snapshot.
Use the same service command with `--restart`, `--stop`, or `--resume`.
Control requests are honored between bounded investigations, not by forcibly
terminating a model call. Interrupted work is recovered only after its task lease
expires; terminal tasks are never resurrected.

On Windows, register this command as a current-user, limited, interactive
at-logon scheduled task with restart-on-failure and no execution time limit.
To avoid a visible startup console, use `wscript.exe` with
`local-agent\start-hidden.vbs`, followed by the quoted absolute Node executable,
trusted `service.mjs` and configuration paths. Add `--check` to validate all
three paths without starting a worker. The launcher waits for the supervisor
and preserves its exit status. Startup errors go to `launcher.log` beside the
configuration, rotated after 2 MiB; it adds no credentials or elevated permissions.
Do not store a password or request elevation. The PC must remain on, the user
must be logged in, and Ollama must be running; this is not an always-on cloud
host. Research uses no Docker commands; separately authorized coding still
requires the isolated executor and has the limitations documented below.

Use only a dedicated, sanitized development checkout, never the main checkout,
a production environment, a Git worktree sharing another checkout's `.git`, or
a workspace containing credentials. The workspace must be clean at task start.
The host supervisor requires a separately provisioned marker at
`.git/gb-agent-workspace` containing exactly `gb-agent-dedicated-workspace-v1`
followed by a newline. This is an operator assertion, not proof that the
workspace contains no secrets. Do not copy production secrets into it.

The supervisor rejects obvious credential names, hard links and Git attributes
throughout the checkout. Symlinks are rejected except beneath the top-level
`node_modules`, where every resolved target must remain inside that directory.
File tools still deny all access to `node_modules`. The supervisor protects
agent implementation, state, configuration and package lifecycle files from
model edits. Tests and ordinary scripts can be edited. These checks are defense
in depth: names cannot identify every secret, and concurrent external writers
are unsupported. Approval and worker state must be stored outside the checkout.

## Executor provisioning

The host supervisor uses the local Docker daemon and a separately built image.
Only provision it from a base image you have independently trusted. With the
pre-existing `gbarena-local-agent:test` base, build offline:

```powershell
docker build --network none --pull=false --target executor --tag gbarena-local-agent-executor:stage4 local-agent
```

The image tag is an operator-controlled trust anchor; do not let untrusted
users rebuild or retag it or control the Docker daemon. An absent or invalid
image fails closed. For a dedicated checkout at `$env:REPO_DIR`, after checking
that it is clean and contains no credentials, provision the marker:

```powershell
[IO.File]::WriteAllText((Join-Path $env:REPO_DIR '.git\gb-agent-workspace'), "gb-agent-dedicated-workspace-v1`n", [Text.UTF8Encoding]::new($false))
```

Provision Linux-compatible dependencies separately using a trusted process;
the executor never downloads packages. The typecheck uses the workspace's
`node_modules/typescript/bin/tsc`, not `npx` fetching. Lint, test and build run
the exact named npm scripts with pre/post lifecycle scripts disabled. The
workspace is read-only during checks. Build output is an ephemeral `.next`
tmpfs; provision an empty `.next` directory in the dedicated checkout first.
Scripts needing other workspace writes will fail rather than modify the host.
Incremental compiler output is explicitly disabled for typechecks. This
project uses `.next-build`, not `.next`; its full build is not yet supported
by the isolated output mount. Fixture checks do not prove full-project builds.

For a **fresh dedicated snapshot only**, an operator can provision from a
pre-vetted npm cache without network or lifecycle scripts. This deletes any
existing `node_modules` in the snapshot. The cache must contain all locked
packages and no credentials, and `.next` must already exist:

```powershell
$cache = 'C:\trusted\offline-npm-cache'
docker --host npipe:////./pipe/docker_engine --config "$env:REPO_DIR\.git\gb-agent-no-docker-config" run --rm --pull=never --network=none --cap-drop=ALL --security-opt=no-new-privileges --read-only --user=1000:1000 --pids-limit=128 --memory=1g --cpus=1 --mount "type=bind,src=$env:REPO_DIR,dst=/workspace" --mount "type=bind,src=$cache,dst=/cache,readonly" --workdir=/workspace --env=HOME=/workspace --env=TMPDIR=/workspace/.next --env=npm_config_cache=/cache --env=npm_config_logs_max=0 gbarena-local-agent-executor:stage4 node /usr/local/lib/node_modules/npm/bin/npm-cli.js ci --offline --ignore-scripts --no-audit --fund=false
```

The absent Docker config path prevents inheriting user proxy settings. Native
dependencies normally installed by lifecycle scripts must be independently
pre-provisioned. Provisioning does **not** guarantee the snapshot passes the
scanner: dependencies can include Git attributes or files with
credential-like names. The current policy rejects those, including some
legitimate package source filenames; do not silently delete functional source
files or weaken checks to make an installation appear successful.

Each check runs in a fresh non-root container with no network, no Docker socket,
no inherited host environment or token, a read-only root and workspace, hidden
`.git` (empty read-only tmpfs) and worker directories, dropped capabilities, no-new-privileges,
resource limits, bounded output and a timeout. Git operations use a separate
container with a writable dedicated workspace, hooks disabled and attributes
forbidden. The worker creates a task branch before edits, rejects a dirty
baseline and unrelated/staged changes, stages only recorded edited paths and
uses the Copilot co-author trailer. Pushing and deployment are never allowed.

The supervisor must control a trusted local Docker daemon. This boundary does
not defend against a malicious Docker administrator, hostile kernel or a
workspace modified concurrently by another process. Model-generated tests can
read the sanitized checkout and print its contents, so do not treat output
filtering or lack of network as protection for secrets in the checkout.

## Worker container and model bridge

The compose file uses a dedicated Docker volume rather than a host checkout.
It runs as non-root with dropped capabilities, a read-only root and resource
limits. The volume is initially empty. **It does not mount the Docker socket**:
this compose worker cannot launch the separate executor, and is not a
production-ready persistent supervisor. Do not add a Docker socket or mount the
host repository, home directory or production secrets into it.

The worker holds the cloud token and has network access. The Ollama bridge
`host.docker.internal:11434` reaches a host service; the worker container is
therefore not a sandbox for model-generated code. Run checks only through the
separate no-network executor above, never in the worker.

## Approval

`AGENT_MODE=auto|commit|manual` controls local approval, not isolation. Manual
grants require the local token and bind the exact task hash, action and parameters;
grants are single-use. Cloud approval fields do not authorize actions. Unknown
actions and modes are refused, and push, deploy and other sensitive operations
remain disabled. Protect the local token.

## Lifecycle and configuration

Set `REPO_DIR` explicitly to the dedicated snapshot and set
`LOCAL_AGENT_STATE_DIR`, `APPROVAL_FILE` and `APPROVAL_LOG` outside it. There
is no default checkout. The default private checkpoint directory is
`$HOME\.gbarena-agent`. The supervisor needs `LOCAL_AGENT_TOKEN`, matching the
running cloud deployment, plus `CLOUD_URL` (HTTPS except loopback),
`OLLAMA_URL` and `OLLAMA_MODEL`. Do not put these in the development snapshot.
Use `node local-agent/index.mjs --check-connection` to authenticate without
claiming work. Windows user environment changes require a fresh process or an
explicit process-environment assignment; updating Vercel variables requires a
new deployment.

Claims, heartbeats, checkpoints, cancellation and completion fence the owner,
running status, lease expiry and version. Checkpoints use a separate counter
for compare-and-set updates within a lease version. Claims, recovery and
terminal transitions increment the version. Recovery runs on every poll and
does not reclaim terminal tasks. Lost result delivery leaves a running task
recoverable rather than falsely reporting a failed commit. Recovery recognizes
existing task commits and only reuses a clean same-HEAD development branch.
It never force-resets divergent branches or discards edits.

The worker verifies a live lease immediately before Git commit; the database
and local Git are not one atomic transaction. Cancellation can race that final
local operation. Commits are private development-only and never pushed.
Tasks without a successful repository action cannot report completion.
Cloud reports contain bounded generated status, not freeform model output;
private model details remain in the local checkpoint.

Run the focused checks from the repository root with
`node local-agent/security.test.mjs` and `node local-agent/approval.test.mjs`.
The security fixture copies the already-installed local TypeScript distribution
and verifies that a genuine type error fails inside the executor.
