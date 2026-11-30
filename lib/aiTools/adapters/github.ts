import type { ToolContext, ToolDefinition } from "../types";

/*
  Real repository integration over the GitHub REST API.

  This is the working coding backend: it reads the actual GameBattles repository,
  searches it, creates a dedicated branch, commits file changes to that branch and
  opens a pull request. It never touches the default branch directly and never runs
  shell commands. Merging/deploys remain separate, Founder-confirmed actions.

  Required env (never invented):
    GITHUB_TOKEN  fine-grained PAT for the repo with Contents: Read/Write and
                  Pull requests: Read/Write (classic PAT: `repo` scope).
    GITHUB_REPO   owner/name (default PrimeGB/gbarena).
    GITHUB_BRANCH base branch (default main).
*/

const API = "https://api.github.com";

interface GithubConfig {
  token: string;
  repo: string;
  branch: string;
}

function config(env: Record<string, unknown>): GithubConfig {
  const token = typeof env.GITHUB_TOKEN === "string" ? env.GITHUB_TOKEN.trim() : "";
  if (!token) {
    throw new Error(
      "GitHub integration is not configured. Set GITHUB_TOKEN (fine-grained PAT with Contents and Pull requests read/write) for the repository.",
    );
  }
  const repo = typeof env.GITHUB_REPO === "string" && env.GITHUB_REPO.trim() ? env.GITHUB_REPO.trim() : "PrimeGB/gbarena";
  const branch = typeof env.GITHUB_BRANCH === "string" && env.GITHUB_BRANCH.trim() ? env.GITHUB_BRANCH.trim() : "main";
  return { token, repo, branch };
}

async function gh(ctx: ToolContext, path: string, init: RequestInit = {}): Promise<Response> {
  const { token } = config(ctx.env);
  return fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "GameBattles-GB-AI",
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: ctx.signal ?? AbortSignal.timeout(20000),
  });
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

async function tree(ctx: ToolContext): Promise<{ path: string; type: string }[]> {
  const { repo, branch } = config(ctx.env);
  const response = await gh(ctx, `/repos/${repo}/git/trees/${branch}?recursive=1`);
  if (!response.ok) throw new Error(`GitHub tree request failed (${response.status}).`);
  const data = (await response.json()) as { tree?: { path: string; type: string }[]; truncated?: boolean };
  return data.tree ?? [];
}

function decode(content: string, encoding: string): string {
  if (encoding === "base64") return Buffer.from(content, "base64").toString("utf8");
  return content;
}

export function githubTools(): ToolDefinition[] {
  return [
    {
      name: "repo_list_files",
      description: "List repository file paths, optionally filtered by a glob (e.g. app/**/*.tsx).",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { optional: ["glob", "limit"], types: { glob: "string", limit: "number" } },
      handler: async (ctx, args) => {
        const entries = await tree(ctx);
        const limit = Math.min(300, Math.max(1, Number(args.limit) || 200));
        const glob = typeof args.glob === "string" ? args.glob.trim() : "";
        const matcher = glob ? globToRegExp(glob) : null;
        const paths = entries
          .filter((e) => e.type === "blob")
          .map((e) => e.path)
          .filter((p) => (matcher ? matcher.test(p) : true))
          .slice(0, limit);
        return { count: paths.length, paths };
      },
    },
    {
      name: "repo_read",
      description: "Read a repository file's contents (use repo_list_files to discover paths).",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["path"], optional: ["max_lines"], types: { path: "string", max_lines: "number" } },
      handler: async (ctx, args) => {
        const { repo, branch } = config(ctx.env);
        const path = String(args.path).replace(/^\/+/, "");
        const response = await gh(ctx, `/repos/${repo}/contents/${encodeURIComponent(path)}?ref=${branch}`);
        if (!response.ok) throw new Error(`GitHub file read failed (${response.status}).`);
        const data = (await response.json()) as { content?: string; encoding?: string; type?: string; path?: string };
        if (data.type === "file" && typeof data.content === "string") {
          const text = decode(data.content, data.encoding ?? "base64");
          const maxLines = Math.min(2000, Math.max(20, Number(args.max_lines) || 400));
          const lines = text.split("\n");
          const clipped = lines.length > maxLines ? `${lines.slice(0, maxLines).join("\n")}\n…[truncated ${lines.length - maxLines} lines]` : text;
          return { path, lines: lines.length, content: clipped };
        }
        return { path, note: "Not a file or too large; use repo_list_files." };
      },
    },
    {
      name: "repo_search",
      description: "Search repository file paths by keyword or glob and return matching paths.",
      risk: "read",
      approval: "none",
      permission: "staff_access",
      args: { required: ["query"], optional: ["glob", "limit"], types: { query: "string", glob: "string", limit: "number" } },
      handler: async (ctx, args) => {
        const entries = await tree(ctx);
        const query = String(args.query).toLowerCase();
        const limit = Math.min(100, Math.max(1, Number(args.limit) || 30));
        const glob = typeof args.glob === "string" ? args.glob.trim() : "";
        const matcher = glob ? globToRegExp(glob) : null;
        const matches = entries
          .filter((e) => e.type === "blob")
          .map((e) => e.path)
          .filter((p) => (matcher ? matcher.test(p) : true))
          .filter((p) => p.toLowerCase().includes(query))
          .slice(0, limit);
        return { query, count: matches.length, matches };
      },
    },
    {
      name: "repo_create_branch",
      description: "Create a dedicated working branch from the base branch for code changes.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: { required: ["name"], types: { name: "string" } },
      handler: async (ctx, args) => {
        const { repo, branch } = config(ctx.env);
        const name = String(args.name).replace(/[^A-Za-z0-9._/-]/g, "-").slice(0, 80);
        if (!name) throw new Error("A branch name is required.");
        const refResponse = await gh(ctx, `/repos/${repo}/git/ref/heads/${branch}`);
        if (!refResponse.ok) throw new Error(`Base branch ${branch} not found (${refResponse.status}).`);
        const ref = (await refResponse.json()) as { object?: { sha?: string } };
        const sha = ref.object?.sha;
        if (!sha) throw new Error("Could not resolve base branch commit.");
        const create = await gh(ctx, `/repos/${repo}/git/refs`, {
          method: "POST",
          body: JSON.stringify({ ref: `refs/heads/${name}`, sha }),
        });
        if (!create.ok) throw new Error(`Branch creation failed (${create.status}).`);
        return { branch: name, base: branch, baseSha: sha };
      },
    },
    {
      name: "repo_write",
      description: "Create or update a file on the working branch and commit it. Provide the full new file content.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: {
        required: ["path", "content", "message"],
        optional: ["branch"],
        types: { path: "string", content: "string", message: "string", branch: "string" },
      },
      handler: async (ctx, args) => {
        const { repo, branch: baseBranch } = config(ctx.env);
        const path = String(args.path).replace(/^\/+/, "");
        const content = String(args.content);
        const message = String(args.message).slice(0, 200) || `Update ${path}`;
        const branch = typeof args.branch === "string" && args.branch.trim() ? args.branch.trim() : baseBranch;
        if (branch === baseBranch) {
          throw new Error("Refusing to commit directly to the base branch. Create a working branch first (repo_create_branch).");
        }
        let sha: string | undefined;
        const existing = await gh(ctx, `/repos/${repo}/contents/${encodeURIComponent(path)}?ref=${branch}`);
        if (existing.ok) {
          const data = (await existing.json()) as { sha?: string };
          sha = data.sha;
        }
        const put = await gh(ctx, `/repos/${repo}/contents/${encodeURIComponent(path)}`, {
          method: "PUT",
          body: JSON.stringify({
            message,
            content: Buffer.from(content, "utf8").toString("base64"),
            branch,
            ...(sha ? { sha } : {}),
          }),
        });
        if (!put.ok) {
          const detail = await put.text().catch(() => "");
          throw new Error(`Commit failed (${put.status}): ${detail.slice(0, 200)}`);
        }
        const data = (await put.json()) as { commit?: { sha?: string }; content?: { path?: string } };
        return { path, branch, commitSha: data.commit?.sha ?? null, committed: true };
      },
    },
    {
      name: "repo_open_pr",
      description: "Open a pull request from the working branch into the base branch.",
      risk: "write",
      approval: "none",
      permission: "founder",
      args: { required: ["title", "head"], optional: ["body"], types: { title: "string", head: "string", body: "string" } },
      handler: async (ctx, args) => {
        const { repo, branch } = config(ctx.env);
        const head = String(args.head).replace(/[^A-Za-z0-9._/-]/g, "-").slice(0, 80);
        const create = await gh(ctx, `/repos/${repo}/pulls`, {
          method: "POST",
          body: JSON.stringify({
            title: String(args.title).slice(0, 200),
            head,
            base: branch,
            body: typeof args.body === "string" ? args.body.slice(0, 4000) : "",
          }),
        });
        if (!create.ok) {
          const detail = await create.text().catch(() => "");
          throw new Error(`Pull request creation failed (${create.status}): ${detail.slice(0, 200)}`);
        }
        const data = (await create.json()) as { number?: number; html_url?: string };
        return { number: data.number, url: data.html_url, head, base: branch };
      },
    },
  ];
}