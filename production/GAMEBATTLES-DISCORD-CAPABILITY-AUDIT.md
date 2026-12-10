# GameBattles AI — Discord Autonomy & Capability Audit

**Date:** 2026-12-10
**Scope:** Production GB-AI Discord integration (`app/api/discord/route.ts`, `lib/discord.ts`, `lib/aiTools/adapters/integrations.ts`, scheduler, identity linking)
**Method:** Full code trace of every Discord code path, production config probes (read-only), unit-test execution, live endpoint checks. No destructive actions taken. No secrets printed.

---

## Architecture in one paragraph

GB-AI's Discord presence is an **HTTP Interactions endpoint** running in the `gbarena` Cloudflare Worker — there is **no Discord Gateway connection and no persistent bot process anywhere in this repository** (searched: no `MESSAGE_CREATE`, no intents, no WebSocket gateway client). Discord sends signed slash-command interactions to `https://gbarena.kyle-mccutcheon58.workers.dev/api/discord`; the Worker verifies the Ed25519 signature, answers `/gb` from static strings, and for `/gb-ai question` runs the shared agent loop (Workers AI) with the central tool registry, then PATCHes the ephemeral reply. The bot therefore **appears offline in Discord** (the README states this openly) and **never sees ordinary messages, joins, or reactions**.

## Production evidence gathered live (read-only)

| Check | Result |
|---|---|
| Unsigned POST to worker + `gamebattles.app` `/api/discord` | Both **401** — signature gate alive and correct |
| `DISCORD_BOT_TOKEN` in production Worker | **Present** as encrypted secret (`wrangler secret list`, names only) |
| `gb_discord_linked_user` RPC in prod DB | **Exists**, restricted to service_role (anon → 401) |
| `gb_ai_approve_tool` / `gb_ai_claim_tool` / `gb_ai_reject_tool` | **All exist**, restricted (anon → 401) |
| `gb_ai_scheduler_claim_due` RPC | **Exists**, restricted (anon → 401) |
| Supabase Discord OAuth provider | **Enabled** (`/auth/v1/settings`: azure, discord, email) |
| `ai_runtime_config` table | Exists; rows hidden from anon by RLS |
| Worker log tail | Connects to `gbarena` worker successfully |
| Tests | `discord.test.mjs` + `discord-linked-identity.test.mjs` **13/13 pass**; `gb-ai.test.mjs` **36/36 pass**; `tsc --noEmit` **clean** |

**Not verifiable from this environment:** the bot's exact Discord permission flags and command registration state. The token exists only in production secrets (correctly — it cannot be extracted), and no founder session was available. The founder-side diagnostic that proves both already exists: `GET /api/staff/gb-ai?discord=status` (and `POST ?discord=sync` to re-register commands). Run that once and `/gb ping` in Discord to close the last gap.

---

## 1. Discord access

- **Connected to correct guild:** App ID and guild ID are pinned in code (`lib/discord.ts:3-4`) and enforced on every interaction (`parseDiscordInteraction` rejects mismatched app/guild). Verification per README: endpoint URL = `https://gbarena.kyle-mccutcheon58.workers.dev/api/discord`.
- **Authentication:** Ed25519 signature verification with 5-minute window — **verified live** (401 unsigned).
- **Read/send messages where authorized:** Only via slash-command replies (ephemeral) and the approval-gated `discord_send_message` tool. There is **no channel listening** — the bot cannot read conversation history, DMs, or thread traffic.
- **Respond to members:** Yes, but only staff (Discord Manage Server/Administrator bitmask) may invoke `/gb-ai`; all replies are **private (ephemeral, flags=64)**. Regular members get only the static `/gb` guidance commands.
- **Message history:** **No** (no gateway, no history-fetch tool).

## 2. Discord management — capability matrix

| Capability | Status | Evidence |
|---|---|---|
| Create text channel | **PARTIALLY WORKING** | `discord_create_channel` exists; requires linked **Founder** + `confirm <id>` second step; text channels only, name regex, inherited perms |
| Edit / delete / move channel | **NOT IMPLEMENTED** | No tool exists |
| Categories | **NOT IMPLEMENTED** | No tool exists |
| Create/manage roles & permissions | **NOT IMPLEMENTED** | `discord_list_roles` (read) only |
| Assign/remove roles | **NOT IMPLEMENTED** | No tool exists |
| Announcements (post to announcement channel) | **PARTIALLY WORKING** | `discord_send_message` accepts type 0/5 channels in-guild; founder + confirm required; plain text only, mentions disabled |
| Pinned messages | **NOT IMPLEMENTED** | No tool exists |
| Embeds | **NOT IMPLEMENTED** | Replies/send are plain `content` only |
| Welcome new members | **NOT IMPLEMENTED** | Impossible without gateway `GUILD_MEMBER_ADD` |
| Moderate messages/members | **NOT IMPLEMENTED** | No tools; README: "Bans, kicks, deletion … are not implemented" |
| Timeout / kick / ban | **NOT IMPLEMENTED** | No tools |
| Tickets/support in Discord | **NOT IMPLEMENTED** | Website support exists; no Discord ticket tools |
| Publish community updates | **PARTIALLY WORKING** | Manually via founder-confirmed send; no scheduling (see §3) |
| Schedule announcements | **NOT WORKING** | Scheduler has no Discord action and nothing runs it on a timer (§3) |
| Manage Discord events/tournaments | **NOT IMPLEMENTED** | No scheduled-events tools; website tournaments are read-only via inspect tools |

## 3. Autonomous community operations

| Capability | Status | Why |
|---|---|---|
| Monitor community activity | **NOT WORKING** | No gateway → bot literally never receives messages |
| Answer questions without staff | **NOT WORKING** | `/gb-ai` is staff-gated (Manage Server+); public `/gb` commands are static canned text with zero AI/tools |
| Identify spam/inappropriate content | **NOT WORKING** | No message intake exists to inspect |
| Welcome new members | **NOT IMPLEMENTED** | No join event listener |
| Publish gaming news/patch notes | **PARTIALLY WORKING** | Research specialists + `web_search`/`web_fetch` exist and can draft; posting needs founder confirm; **no slides/presentation tool** |
| Weekly community updates | **NOT WORKING** | See scheduler finding below |
| Promote tournaments/ladders | **PARTIALLY WORKING** | Can read live tourney/ladder data and draft posts; sending is founder-confirmed only |
| Notify staff of issues | **PARTIALLY WORKING** | `investigate_site_problem` searches bug reports/disputes/staff cases; no proactive Discord alerting path to staff channels |
| Engagement posts/polls | **NOT IMPLEMENTED** | No poll tool; send is plain text |

**Scheduler finding (High severity):** `scheduler_create/list/cancel/run_due` tools and the `gb_ai_scheduler_claim_due` RPC all exist, but (a) the allowed actions are only `web_search`, `web_fetch`, `project_index_refresh`, `local_create_task`, `website_check` — **no Discord posting action**, and (b) **nothing invokes `scheduler_run_due` automatically**: `wrangler.jsonc` has no cron triggers and there is no `scheduled()` handler. Scheduled tasks execute only if GB-AI itself calls `scheduler_run_due` during a conversation.

## 4. GameBattles website connection

**Working (code-verified + tests pass):**
- Read-only inspection tools shared with web: `inspect_games`, `list_tournaments`, `inspect_tournament`, `inspect_match`, `inspect_team`, `inspect_profile`, `rankings`, `investigate_site_problem` — staff-gated. Privacy-safe columns verified: **no gaming IDs, emails, or Discord IDs are selected** by inspectors.
- Identity: Discord OAuth linking via Supabase (provider confirmed **enabled** in production; link UI at `/profile/security`). `resolveDiscordUserId` maps Discord → GB account server-side via service-role RPC (exists in prod).
- Linked **Founder** Discord turns share the web workspace/history atomically (test-verified). Linked staff get conversation memory + knowledge recall. **Unlinked users get no tools, no memory, no knowledge, no project context** — fail-closed (test-verified).
- Approvals: Supabase-backed `ai_tool_requests` with actor/tool/args/run binding; approve/claim/reject RPCs **confirmed present in production**; argument substitution and replay are blocked server-side.

**Limits:** Discord identity confers nothing unless the linked GB account itself is staff/founder. All write tools (`discord_send_message`, `discord_create_channel`, `vercel_deploy`) additionally require **Founder** permission *and* a second confirmation typed as `confirm <request-id>`.

## 5. Autonomy test (live execution)

**Not executed — and why:** a live test requires either the bot token (exists only in production secrets; correctly unextractable) or Discord's Ed25519 private key to sign a forged interaction (does not exist outside Discord). Substituting either would be a security violation, so no simulated "proof" is claimed. Substituted evidence: live 401 signature-gate probes on both domains, production secret/RPC/provider presence probes, worker log-tail connection, 49 passing unit tests covering the exact interaction→tool→approval→delivery paths with mocked Discord/DB/model, clean TypeScript.

**Founder-run live checks (2 minutes, no code):** (1) `/staff/gb-ai` → Discord status shows bot authenticated + per-channel view/send flags + commands registered; (2) in Discord run `/gb ping`; (3) as linked founder run `/gb-ai question: list the text channels` (read tool, immediate), then `/gb-ai question: post "test" to #announcements` → expect a pending approval ID, then `confirm <id>` (write path).

## 6. Missing capabilities — exact fixes (all free, existing infra)

| Missing | Root cause | Free fix |
|---|---|---|
| Scheduled Discord announcements/weekly updates | No `discord_post` scheduler action; no cron runner | Add a `discord_post` action to the scheduler executor reusing the existing guild-checked send path (pre-approved template or approval-gated), and add a **Cloudflare cron trigger** (`wrangler.jsonc` `triggers.crons`) invoking `scheduler_run_due`. Cron triggers are included on the free plan. |
| Channel edit/delete, categories | Tools not written | Add REST tools to `integrations.ts` (`discord_edit_channel`, `discord_delete_channel`) with the same founder+confirm gate. Creator already works; bot permission flags decide success — verify via `?discord=status` first. |
| Role assign/remove, role CRUD | Tools not written | Add `discord_assign_role`/`discord_remove_role` (founder+confirm) with hierarchy guard (never escalate above bot's own top role). Free REST calls. |
| Pins, embeds | Tools not written | Add `discord_pin_message` and an `embeds` option on send. Free REST calls. |
| Discord events/tournaments | Tools not written | Add scheduled-events REST tools (`create/list__guild_events`). Free. |
| Welcome members, spam monitoring, message moderation, seeing regular chat | **Architecture**: HTTP-only, no gateway | Requires a persistent gateway connection. Free options: **(a)** small discord.js gateway bot on your existing always-on local-agent PC (free, but dies when PC sleeps); **(b)** Cloudflare Durable Object gateway client with WebSocket hibernation (free tier viable, most work). No paid service needed either way. Until one exists, passive monitoring is impossible — this is the single architectural blocker. |
| Public member Q&A with AI | Intentional staff gate | If wanted: relax `/gb-ai` `default_member_permissions` and rely on linked-identity checks for tools; keep write tools founder-only. Free config/code change. |
| `/api/discord` on `gamebattles.app` (Vercel) | Route calls `getCloudflareContext()` unguarded — throws off-Cloudflare after signature check | Works today **only if** Discord's endpoint URL is the worker URL (per README). For resilience, mirror the staff route's try/catch + `process.env` fallback. Not urgent if portal URL is the worker. |

## 7. Definitive answer

**No. You cannot give GB-AI a Discord instruction in plain English and expect independent execution today.**

What actually happens when a linked Founder (with Discord Manage Server permission) asks `/gb-ai question: …`:

1. **Read-only requests execute immediately** — guild info, channel/role/member lists, website inspection (ladders, matches, teams, tournaments, rankings, site problems), research, memory. This part genuinely works end-to-end (code + 49 tests + production config probes).
2. **Discord write requests stop and wait for you** — sending a message or creating a channel creates a pending approval; nothing happens until you type `confirm <request-id>` in a follow-up question. The bot never acts on Discord unprompted.
3. **Most management actions don't exist at all** — no channel edit/delete, no categories, no roles assignment, no pins/embeds, no moderation, no timeouts/kicks/bans, no tickets, no events, no polls.
4. **All autonomous/passive behavior is absent** — no monitoring, no welcoming, no spam detection, no scheduled posts — because there is no gateway connection and no cron runner. The bot is a slash-command responder, not a resident community operator, and shows as **offline** in the member list.

**Exactly what prevents full autonomy:** (1) HTTP-interactions-only architecture — no gateway for passive intake; (2) no cron trigger wired to the scheduler, and no Discord action inside it; (3) write tools deliberately gated behind Founder identity + single-use confirmation (by design, and correctly so); (4) unimplemented tool surface for roles/channels/pins/events/moderation. Items 2–4 are fixable with free code additions on existing infrastructure per §6; item 1 needs a gateway host (local PC bot or Durable Object) if passive monitoring/welcoming is ever required.

**Bottom line:** GB-AI in Discord is today a **staff-only, approval-gated, read-mostly assistant reachable by slash command** — solid and safe, but not an autonomous community operator. Nothing found is broken; the gaps are unbuilt features and the gateway architecture, not defects.
