# GameBattles Discord Integration Status

**Last checked:** 2026-12-11
**Scope:** Existing Discord bot, Gateway Worker, shared GB-AI brain and the current community-management tools.
**Release status:** PR #13 is merged. The main Cloudflare production build and the updated Discord Gateway Worker have both deployed.

## Production baseline verified

- The existing `gbarena-discord-gateway` Worker is deployed as version `511d261d-0f0b-49b3-808e-1cb4254635a8`; no new Discord application or bot was created.
- Live Gateway health reports `configured=true`, `secretConfigured=true`, `connected=true`, `botReady=true`, `failures=0`, and `reconnects=2`.
- The existing internal brain endpoint reports `configured=true`. This confirms the shared secret and rate limiter are present; it does not expose or validate secret values.
- Live Gateway health reports `contentIntent=false`. The bot is online but only answers direct mentions and DMs; it does not process ordinary unmentioned guild messages.
- Message Content Intent has been enabled and saved in the existing application's Developer Portal. The updated Gateway is deployed, but the live health endpoint remains in its fallback state until an authenticated reconnect is run.

## Implemented in this change

- Routine staff-authorized actions no longer require a separate Founder confirmation: create text channels and categories, move text/announcement channels within the configured guild, publish embed announcements, and send messages with mentions suppressed.
- Staff tools can read recent messages in bot-accessible text, announcement, and thread channels. Cross-guild channel/category IDs are rejected.
- A staff-gated reconnect tool uses the server-side internal secret and a fixed Gateway URL. The authenticated reconnect clears the failed resumable session and retries Identify with Message Content Intent, allowing recovery after the existing application setting is enabled.
- The shared Discord brain stops before model inference or tools for users without linked GameBattles staff access. This is a private Founder/staff operations assistant, not a public community Q&A bot.
- The shared GB-AI prompt now describes these actions and states the current Gateway limitations so the model cannot claim unsupported behavior.
- The Cloudflare production application build completed from the merged `main` commit; `/api/health` returned HTTP 200 with database health passing.

## Validation

- Focused Discord/Gateway tests: **26 passed, 0 failed**.
- Full unit suite: **339 passed, 0 failed**.
- AI prompt checks: passed.
- Gateway and application TypeScript checks: passed.
- ESLint: no errors; three pre-existing Gateway warnings.
- Next.js production build and Cloudflare OpenNext build: passed. Existing filesystem-tracing warnings remain.
- Both main Worker and Gateway Wrangler dry-runs passed. The main Worker dry-run also reported existing duplicate `modes` keys in generated build output.
- PR #13 passed all 13 checks. Its Cloudflare preview returned HTTP 200 from `/api/health`.
- The updated Gateway Worker deployed successfully and its `/health` endpoint returned HTTP 200. No live Discord channel mutation or message was used as a test.

## Still blocked or not implemented

1. **Gateway intent retry:** The existing app's **Message Content Intent** setting is enabled and the updated Gateway is deployed, but live health still reports `contentIntent=false`. An authenticated linked staff member must ask GB-AI to reconnect the Gateway, then verify `/health` reports `contentIntent=true`. Replies remain mention-based in guild channels and normal in DMs; unmentioned guild chat is intentionally not handled.
2. **Welcome experience:** Member-join events and server onboarding/Welcome-screen configuration are not implemented or verified. Discord server access is required to choose and configure the public Welcome destination; no verification or onboarding settings were changed.
3. **Roles and permissions, moderation, support workflows, Discord events, recurring weekly posts/slides:** These tools and workflows are not implemented. Security-sensitive role/permission and moderation actions must retain Founder approval.
4. **Acceptance test:** The requested category/channel organization and announcement workflow has not yet been executed against the live server. It requires an authenticated linked GameBattles staff session. The staff workspace was signed out during this verification, so no Discord channel or message was changed.

The Gateway's online state proves its connection and heartbeat, not AI inference, linked identity, channel permissions, message-content access, or the unimplemented capabilities above.
