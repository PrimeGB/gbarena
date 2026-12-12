# GameBattles

## Bringing Back Competitive Gaming

GameBattles is a modern recreation inspired by the golden era of online competitive gaming.

Our mission is to restore the rivalries, rankings, ladders, tournaments, team battles, and community-driven competition that made online gaming unforgettable.

Built by gamers, for gamers.

---

## Authenticated browser checks

`npm run test:browser` runs a real browser check of QA sign-in, session
persistence, profile privacy, staff access denial, and logout. It requires two
existing, distinct `qa.*` member accounts and these environment variables:
`E2E_BASE_URL`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_ANON_KEY`,
`E2E_SUPABASE_SERVICE_KEY`, `E2E_QA_USERNAME`, and
`E2E_OTHER_QA_USERNAME`. Use an isolated test project where possible; never
commit the service key or expose it to untrusted pull requests. The check does
not create accounts or send email. Install Playwright's Chromium browser with
`npx playwright install chromium`, or set `E2E_BROWSER_PATH` to an existing
Chromium-based browser. This check is not a substitute for the remaining
team, match, tournament, staff, Founder, and integration journeys.
The manually dispatched GitHub Actions workflow requires those values in the
`e2e` environment and refuses the production database. Protect that environment
and use credentials for a separate, isolated test project.

## Saved gaming IDs and roster display

Players can save gaming IDs in their profile and choose whether public team
rosters show their username or the saved GT for that team's platform and game.
If there is no corresponding GT, the roster shows their username. Saved IDs
are not proof of platform account ownership. Match lineups use saved GTs
regardless of that preference; game invitations are arranged by the players,
not sent automatically. A numeric SteamID64 is not a playable GT.

The draft database migrations have not been applied to production. Rehearse
them and any application rollback against an isolated copy of the actual
schema and verify a restorable backup before a future release.

## Current Status

🚧 Active Development

GameBattles is currently being rebuilt from the ground up using modern technology while preserving the competitive spirit that made the original experience special.

The platform is not yet publicly released.

The signed-in activity page provides a general feed and saved Favorites.
Community updates remain in the feed for 48 hours unless saved. The profile's
Following box previews recent activity from followed players and teams.
Players can react to match and award moments and share activity links. Staff
create the first free Community Cup with an announced date and time; the
next one is then scheduled automatically each week. Tournament registration
remains closed until staff explicitly opens it after setting a future date.
Tournaments are crossplay unless marked system-only. Weekly winners receive 5
credits and a winner award per player. Staff can award the previous month's top
team 25 credits and a champion award per player. Apply the community and
competition migration in `supabase/migrations` before deploying these features.

The home-page hero uses only its existing curated images. It no longer adds
storefront or trending-game art automatically; future game art should feature
games that have ladders on GameBattles.

The award catalog includes staff-reviewed player, staff, and community awards.
Signed-in members can submit site bugs through the Suggestions Box. Staff review
reports and award cumulative Bug Finder tiers after confirming a unique issue
has been fixed (1, 3, 5, and 10 fixes). Referral links are available from a
player's awards page; an invite qualifies after the new member verifies their
email and links a gaming account not already claimed by another account. The
referral tiers unlock at 1, 3, 5, and 10 qualified invites. Staff review bug
reports in the Awards & Trophy Management portal, where decisions are audited.
Apply the tiered bug and referral awards migration in `supabase/migrations`
before deploying these features.

### Monthly seasons, Hall of Fame and community moments

`/players/top` offers current and past monthly season boards for players and
teams, globally, per game, and per game/ladder (combined across platforms).
`/teams/top` redirects to the real team board rather than example teams.
Seasons use UTC calendar months. Only finalized completed matches count.
Season recognition requires at least five matches and one win on the relevant
board; records sort by wins, then losses, with equal records sharing places.
The global Top 10 includes everyone tied at an eligible Top 10 place.
All-time records are preserved.

The dashboard's Awards & Achievements section links to `/champions`, the Hall
of Fame. Completed seasons grant exclusive edition badges for global Top 10
and global/game/game-and-ladder champions. Rare honours recognise ten wins
without a loss, fifty matches with a win, and a third global season title.
Player award pages show earned season badges. Team pages keep their original
compact layout with an Achievements label in the main box; small earned awards
there are deferred, and no seasonal gallery is shown on team pages. Clearly marked
fictional previews illustrate recognition when no competitors have qualified.
Season honours are separate from manually granted awards and credit rewards.
The compact Hall of Fame opens on the latest season with recognition, showing
players and teams together. Multiple category titles share one champion entry;
the Top 10 and rare collection remain visible alongside instead of repeating
tall award cards. Empty selections show labelled examples without an extra
preview click. Each seasonal award has its own original metallic illustration:
a winged cup, star medal, unbroken phoenix, forged hammer and orbital crown.

Apply `20261114220000_season_archives_and_honours.sql` and
`20261114221000_community_feed_milestones.sql` before deploying these views.
The protected archive and honour tables are refreshed by `gb-season-archives`
every minute and after migration. Corrected results queue affected seasons;
the worker reconciles archives, revoked/reassigned badges, and later Dynasty
eligibility. Pending-correction boards read finalized results immediately.
Honour changes are included in Founder audit history.

The community and profile Following feeds include wins, new teams, public
friendships, captured team rank climbs, tournament champions, awards and season
honours. Rival moments require a win against the same opponent after losing
their immediately previous finalized meeting in the same game and ladder.
Friendships require both players' public-friend settings; private/revoked
sources also disappear from Favorites. Tournament wins use a recorded decision,
staff decision log or reward timestamp, never bracket creation time, and do
not attribute historical wins to a team's present-day membership.

Existing free weekly team-cup scheduling is preserved; events require an
announced template. Team and solo tournaments can be listed with dates TBD,
but registration stays closed until staff opens it.
Run `supabase/tests/season_competition.sql` after the migrations to exercise
eligibility, ties, rarity, result corrections and feed privacy in a rolled-back
transaction (the fixture bypasses only new-match roster admission).

## Battlefield 6 Solos TDM

The BF6 `singles` ladder is 1v1 Team Deathmatch: play the full 10 minutes,
most opponent kills wins, then next-kill sudden death for a tie. There is no
15/25-kill cutoff. Hosts must configure and test Portal themselves; the site
does not control the game or provide an already-tested experience code.
The public ladder rules include Portal setup, evidence requirements and
EA/map research links. This is a GameBattles ruleset, not an EA-endorsed preset.

Choose Random or preselect Saints Quarter or Empire State, using the small
TDM combat zones. Random draws happen at acceptance; a chosen map applies to
every game in the Best of 1/3 series. `additional_rules` preserves that choice
in the finder and accepted match. Apply
`20261115023000_bf6_solos_tdm.sql` before deploying: the database locks the
rules, validates the map pool, and preserves assigned maps after acceptance.
Run `supabase/tests/bf6_solos.sql` for rollback-only real acceptance and
forged-settings checks; it creates no persistent teams or matches.

## Team founding history

Directly above Achievements, team headers show their saved founding date in
UTC, plus a linked original founder when recorded. Existing creation dates are preserved; unknown legacy
creators are not inferred from the current leader. Apply
`20261114225000_immutable_team_founding.sql` before deploying this header.
New teams have their founding date and founding account recorded by the
database, ignoring client-supplied founding details. These fields cannot be
edited, including when leadership changes. Historical founder identifiers
survive account removal; an unavailable account is labelled rather than
reassigned. Verified historical creators may be recorded through a one-time
admin migration, never inferred automatically or exposed as an editable field.
`supabase/tests/team_founding.sql` checks spoofed inputs,
immutability, normal edits and leadership transfers inside a rollback.

---

## Supported Games

- Call of Duty
- Battlefield
- Fortnite
- Apex Legends
- Rainbow Six Siege
- Rocket League

Additional titles may be added based on community demand.

---

## Technology Stack

### Frontend
- Next.js
- React
- TypeScript

### Backend
- Supabase
- PostgreSQL

### Hosting
- Vercel
- Cloudflare Workers (OpenNext)

For Cloudflare Workers Builds, set the build command to
`npm ci && npm run build:cloudflare` and the deploy command to
`npx wrangler deploy`. This installs the project dependencies before running
the OpenNext adapter and lets Wrangler publish the generated Worker. The local
`npm run preview` and `npm run deploy` scripts build the Worker before serving
or deploying it.

The Worker explicitly enables `fetch_redirect_error` because its compatibility
date predates support for `redirect: "error"`. This keeps outbound requests
from following redirects while allowing them to reach their intended origins.

Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and
`NEXT_PUBLIC_VAPID_PUBLIC_KEY` as Cloudflare build variables so Next.js can
embed public configuration at build time. Add the values needed at runtime
under the Worker’s Variables & Secrets: those same public values, plus
`SUPABASE_SERVICE_ROLE_KEY`, `PAYPAL_ENV`, `PAYPAL_CLIENT_ID`,
`PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `RESEND_API_KEY`, `EMAIL_FROM`,
and `EMAIL_WEBHOOK_SECRET`. Keep secret values in Cloudflare, never in source
control.

### Shared GB-AI workspace and cloud references

Apply `20261202010000_shared_ai_workspace.sql`,
`20261202020000_cloud_reference_worker.sql` and
`20261202030000_shared_founder_interfaces.sql` before publishing the shared workspace.
Run `supabase/migrations-test/shared_ai_workspace_test.sql` for rollback-only
authorization, history, scheduler claiming, terminal-state, expiry and recovery
acceptance checks. Do not replay unrelated historical migrations.

Founder chat now saves complete turns atomically in the existing conversation
tables, restores owned unexpired history, recalls shared knowledge and streams
OpenAI Responses and Cloudflare text incrementally alongside actual tool progress.
Cloudflare receives the tool argument schemas and executable JSON protocol.
Tool-call JSON is withheld from the answer stream; completed text and real tool
events remain visible. Empty provider frames are not progress updates.
Truncated provider streams fail explicitly.
Linked Founders use the same canonical workspace through web and Discord;
Discord appends use a service-only helper that verifies the linked Founder.
Concurrent history updates fail explicitly rather than overwrite another session.
Initial simultaneous turns cannot create disconnected workspace forks.
The existing command panel shows real development/schedule state, cloud heartbeat
and revision-checked model controls. The browser-local Schedule planner remains
separate from executable scheduled tasks. Task status is read through the
service client only after Founder authorization; authenticated table access
remains revoked. Missing service configuration fails explicitly.
Executable task schedules accept five-field cron expressions, including stepped
day and weekday fields. The next matching time must fall within one year.
The general task scheduler runs when explicitly invoked; the cloud reference
worker below runs independently on its own cron schedule.

The manual `gb-ai-cloud.yml` acceptance workflow uses runner-local Qwen 2.5
Coder 3B on a free public-repository CPU runner. It generates an actual project
test, executes it without network access and requires rejection of both
always-accept and always-reject implementation mutations. Stream progress and
bounded failure diagnostics distinguish inference stalls from test failures.
It is not a continuous coding worker and cannot push or deploy.

`ai_runtime_config` selects the shared provider/model without rebuilding.
Website endpoints and configured Discord storage use those settings. Production
inference is blocked until an independently verified, enforceable zero-cost
provider is available; environment flags alone do not prove billing safety.
Cloudflare's paid plan can charge for usage above its free allocation, and the
per-user limiter is not an account-wide spending cap. Vercel Gateway credentials
are rejected if paired with a non-Gateway endpoint.
`GB_AI_USE_WORKER=1` relays both web chat endpoints to the fixed Worker, retaining
Bearer authentication without forwarding browser cookies. The Worker must be
published with the matching API code and its own Supabase settings first.
The separate CopilotKit endpoint is disabled while the shared Worker is active.
Direct inference also requires explicit zero-charge verification and never uses
the Vercel AI Gateway endpoint.

The Supabase `gb-ai-cloud-references` job checks every five minutes and starts
at most one daily retrieval for each of three fixed public documentation sources
(MDN HTTP status, PostgreSQL locking and row security), staggered eight hours
apart. It starts disabled. Enable `ai_runtime_config.cloud_enabled` only after
the acceptance tests pass. The worker uses the existing scheduler/run tables,
persists heartbeat and sourced reference excerpts in shared knowledge, versions
older content, refuses duplicate active runs and expires interrupted requests.
Three failed attempts suspend further automatic attempts. Pause/cancel individual
tasks or disable `cloud_enabled` to stop it. It does not invoke models, send
private code, execute shell commands, modify application files or deploy.
This is bounded reference retrieval, not autonomous cloud development.
Reference jobs that exhausted their retries because page extraction removed the
readable content are requeued once when the extraction fix is installed.

Discord account identity is resolved only from the verified Supabase Discord
OAuth identity, not self-entered profile IDs. Discord OAuth must be configured
and each staff member must link their account before staff permissions or shared
Founder history are available in Discord.

Discord tools can read guild metadata, members, channels, roles and recent
history in bot-accessible channels. Authorized staff can create categories and
channels, organize text/announcement channels, and publish embeds without an
extra Founder confirmation. Every target is checked against the configured
GameBattles guild and message mentions are suppressed. These operations still
depend on the bot's Discord permissions. Role/permission changes, moderation,
member welcomes, support workflows, Discord events and recurring announcements
are not implemented. The Worker needs its own authorized Supabase configuration
for shared persistence; a successful private `/gb ping` proves only signed
interaction connectivity.

The existing isolated Windows agent remains separate from the cloud reference
worker. Cloud coding, a dedicated VS Code agent and free hosted inference/search
must not be described as active until their independent prerequisites and real
acceptance tests are verified.

### GB-AI Discord connections

The existing bot is used by both the signed interactions endpoint in the
`gbarena` Worker and the separate `gbarena-discord-gateway` Worker. The Gateway
uses a Durable Object for its persistent connection and forwards messages to
the same GB-AI brain and permission registry. Its public `/health` endpoint
reports connection/READY state without exposing secrets. The existing
application's Message Content Intent has been enabled. The currently deployed
Gateway still reports its old fallback state until the updated Worker is
deployed and an authorized staff member uses GB-AI's reconnect action; verify
`contentIntent=true` in `/health` to verify the retry. Guild replies remain
mention-based and DMs accept normal messages; unmentioned guild chat is not
handled. GB-AI in Discord is for linked GameBattles staff operations, not public
community Q&A. A successful Gateway health check does not prove channel
permissions, linked identity, persistence or inference.

The interactions endpoint remains
`https://gbarena.kyle-mccutcheon58.workers.dev/api/discord`. Only signed Discord
requests are accepted; commands are restricted to GameBattles Community.
Endpoint verification synchronizes `/gb` and `/gb-ai` by name without deleting
other commands. An authenticated Founder with portal access can inspect bot
authentication, server access, channel permission flags and registered command
options using `GET /api/staff/gb-ai?discord=status`. `POST /api/staff/gb-ai?discord=sync`
checks access, synchronizes the two commands and checks again without inference.
Permission flags do not prove that role hierarchy permits role changes.

`/gb ping` checks the interactions endpoint, `/gb help` lists capabilities, and
`/gb link` opens the existing profile-security page. Public `/gb` guidance
commands cover getting started, ladders, teams, matches, tournaments and support
without a model call. `/gb-ai question` is available to server moderators, but
the shared brain only runs for linked GameBattles staff. Authorized staff can
give plain-language operations requests by mentioning GB-AI in a guild channel
or sending it a DM. The shared registry applies linked-account permissions;
configured storage supplies conversation history and sourced knowledge only
after a linked GameBattles identity has verified staff access. Credentials
never enter model messages. Do not submit private source code. The AI binding
and per-user rate limiter are defined in Wrangler.
Limits are approximately five questions per minute per Cloudflare location,
not a strict account-wide spending cap. Workers AI billing/free quotas apply.

See the shared-workspace section above for the current tool/approval boundary.
Routine channel organization and announcement tools run immediately for
authorized staff when their registry metadata says approval is `none`.
After deploying the Gateway update, authorized staff can ask GB-AI to reconnect
it and verify its intent state. Unmentioned guild chat, welcome events,
moderation, role management and scheduled Discord posts remain separate
capabilities and must not be assumed from the Gateway's online state.

### Founder GB-AI workspace

Founders with staff-portal access can open `/staff/gb-ai` from their staff
dashboard. The original core-centered workspace uses the shared configured
model. It fits directly below the red navigation bar:
the page does not scroll, while chat history scrolls inside its own column.
On mobile, AI Core and Chat tabs switch between the two views above the existing
mobile navigation. The desktop chat occupies about 22% of the workspace,
leaving more room for the original angular AI core and rolling perspective
grid. Bright multicolor trails travel through the grid, circuit paths and
frame continuously, with faster Canvas streams while awaiting a reply.
These are decorative animations, not proof of autonomous site operations.
Canvas motion pauses in hidden tabs and all animation honors reduced-motion
preferences. Discord opens the community server or prepares a discussion
prompt. Authorized GB-AI tools can now read recent accessible channel history
and organize/publish routine community content. Site info offers overview,
competition and work-queue snapshots.
Schedule is a per-Founder browser-local planner for dated AI tasks and
reminders, with completion and confirmed removal controls. It uses no automatic
notifications or execution. Clearing browser storage removes this planner;
it does not synchronize between devices. Storage failures are shown explicitly
and unreadable saved data is never silently overwritten.
`/api/staff/gb-ai` validates the Supabase bearer
session, current Founder role and portal access on every request. It runs
natively on Vercel unless `GB_AI_USE_WORKER=1` enables the fixed Worker relay.
Neither a Discord token nor a service-role key is needed to persist Founder
chat; privileged tools independently require their authorized server configuration.

GB-AI receives the current conversation (up to six turns) and a whitelist of
aggregate counts from `owner_dashboard_overview`, not account identities,
private reports or site code. Complete conversation turns are now saved in
owned shared storage and restored after reloading. The
existing rate limiter allows approximately five questions per minute per
user/location; it does not enforce an account-wide billing limit. Production
inference remains blocked until a zero-cost provider can be verified.

The assistant can discuss operations, recall shared knowledge, draft content and
invoke configured tools through the central permission/confirmation registry.
Capabilities still depend on actual configured integrations; no voice or
unrestricted cloud development is implied by the command-center design.

### Friendly tournament requests
Signed-in players can request a friendly event at `/tournaments/request`.
Requests go to the Founder as replyable inbox messages, with a shortcut on the
staff dashboard. Staff discuss availability and details before arranging an
event; submitting a request does not create or guarantee a tournament. Apply
`20261122223000_friendly_tournament_requests.sql` before deploying this flow.

### Feedback email notifications
Signed-in players' suggestions and bug reports are saved for staff review in
`/staff/feedback` and sent to the Prime owner inbox. Bug reports require a
verified account email and remain eligible for review in the Bug Finder queue
under `/staff/awards`. Staff can mark suggestions reviewed; that does not
automatically publish them as accepted suggestions.
New bug reports include the selected site area and any device or browser details
in the staff queue, owner inbox, and owner email.
To also email the owner, configure these server-side environment variables in the deployment:

- `SUPABASE_SERVICE_ROLE_KEY` — server-only key used to look up the Prime owner's account email
- `RESEND_API_KEY` — a Resend API key
- `EMAIL_FROM` — a sender address verified with Resend

The page reports separately if saving feedback or the email notification fails.

### Version Control
- GitHub

---

## Staff Administration

The private staff portal uses role-based permissions enforced by Supabase RPCs:

| Rank | Authority |
| --- | --- |
| Moderator | Review reports and handle basic moderation cases |
| Senior Staff | Moderator duties, escalations, and review of report decisions |
| Administrator | Match disputes, awards, staff oversight, and enforcement work |
| Founder — Prime | Full staff authority, including rank assignment and exclusive awards |

Apply the staff portal, private-roster, approved-email, and staff-administration
Supabase migrations in timestamp order before deploying these workflows. The staff
administration migration promotes the two configured Founder accounts and will
stop unless both accounts and their profile rows exist. It has not been applied to
production as part of this code change. Do not add account emails or service-role
credentials to source control, and do not enable self-service Founder claims.

Only Founder — Prime can assign or remove staff ranks. Rank and directory changes,
case decisions, match corrections, and award grants/revocations are recorded in the
append-only staff activity log with a reason and relevant before/after values.
Ordinary staff cannot edit or erase audit history.

Player reports are submitted through `/report` and reviewed in the staff dashboard.
Players can request profile awards through `/awards`; authorized staff search
players or teams, review requests, and manage grants in `/staff/awards`.
Staff-granted awards appear on player and team profiles; revoked awards remain
visible only to authorized award staff.
Match review continues to use the existing dispute-ticket workflow and writes its
finalized score changes to the activity log.

### Founder Site overview and audit history

The Founder-only Site overview card opens site totals, searchable activity logs,
account/team lookup, and logging coverage/service links. Audit searches support
actor, category, audience, target IDs, UTC date ranges, and transaction IDs.
Downloads are private JSON files containing all matching records up to 5,000;
narrow the filters for larger searches. Preparing a download is itself audited.

Apply `20261114190000_founder_searchable_audit.sql` before deploying the audit UI.
Database triggers capture saved changes to the allowlisted sources in
`owner_audit_sources`, including profiles, rosters, matches/disputes, forums,
reports, awards, credits, staff access, and tournaments. They retain actor
identity/role, target information, selected before/after values, changed-field
names, and a shared database transaction ID. Unauthenticated service writes
are labelled System / service rather than assigned to a guessed member.
Counter-only updates are not logged. Changes and their audit records commit
together; a logging failure fails the originating write.

New records are append-only for application users. A daily `pg_cron` job removes
records older than 12 months. Existing staff/moderation logs remain in their
original tables with their existing retention and appear in the combined search;
historical actor names use current profile names where snapshots were not saved.
Unlogged historical member actions cannot be reconstructed.

Private profile values, free-form report/proof contents, and gaming account IDs
are recorded only as changed-field markers. Passwords, tokens, private messages,
and payment details are not captured. Sign-ins, failed requests, browser errors,
and platform outages remain in the provider consoles, not this saved-action log.
Coverage reports list the actual enabled capture triggers and retention schedule.

Validation: `node --test tests/owner-audit.test.mjs` checks date boundaries and
change presentation. `supabase/tests/owner_audit.sql` runs database capture,
authorization, pagination, immutability, and retention assertions in a transaction
that rolls back; it requires a migrated database with Founder and member profiles.

---

## Roadmap

### Phase 1
- User Accounts
- Player Profiles
- Team Creation
- Ladder Rankings

### Phase 2
- Match Finder
- Match Reporting
- Dispute System
- Automated Rankings

### Phase 3
- Tournaments
- Playoffs
- Awards System
- Seasonal Competition

### Phase 4
- Mobile Optimization
- Advanced Statistics
- Expanded Game Support

---

## Mission Statement

GameBattles is more than a website.

It is an effort to restore the competitive gaming experience that built lifelong rivalries, friendships, and unforgettable moments.

The goal is simple:

*Bring Back Competitive Gaming.*
