# GameBattles Discord Integration Status

**Last checked:** 2026-12-10
**Scope:** Existing Discord bot, Gateway Worker, shared GB-AI brain and the current community-management tools.
**Release status:** Follow-up PR #13 is open; its code changes are not in production yet.

## Production baseline verified

- The existing `gbarena-discord-gateway` Worker is deployed as version `6c4bf6a9-658c-4b76-94b2-fbc1561e23a0`; no new Discord application or bot was created.
- Live Gateway health reports `configured=true`, `connected=true`, `botReady=true`, a recent heartbeat acknowledgement, `failures=0`, and `reconnects=1`.
- The existing internal brain endpoint reports `configured=true`. This confirms the shared secret and rate limiter are present; it does not expose or validate secret values.
- Live Gateway health reports `contentIntent=false`. The bot is online but only answers direct mentions and DMs; it does not process ordinary unmentioned guild messages.
- Message Content Intent has now been enabled and saved in the existing application's Developer Portal. The currently deployed Gateway remains in its old fallback state until the updated Worker is deployed and its authenticated reconnect action is run.

## Implemented in this change

- Routine staff-authorized actions no longer require a separate Founder confirmation: create text channels and categories, move text/announcement channels within the configured guild, publish embed announcements, and send messages with mentions suppressed.
- Staff tools can read recent messages in bot-accessible text, announcement, and thread channels. Cross-guild channel/category IDs are rejected.
- A staff-gated reconnect tool uses the server-side internal secret and a fixed Gateway URL. The authenticated reconnect clears the failed resumable session and retries Identify with Message Content Intent, allowing recovery after the existing application setting is enabled.
- The shared Discord brain stops before model inference or tools for users without linked GameBattles staff access. This is a private Founder/staff operations assistant, not a public community Q&A bot.
- The shared GB-AI prompt now describes these actions and states the current Gateway limitations so the model cannot claim unsupported behavior.

## Validation

- Focused Discord/Gateway tests: **26 passed, 0 failed**.
- Full unit suite: **339 passed, 0 failed**.
- AI prompt checks: passed.
- Gateway and application TypeScript checks: passed.
- ESLint: no errors; three pre-existing Gateway warnings.
- Next.js production build and Cloudflare OpenNext build: passed. Existing filesystem-tracing warnings remain.
- Both main Worker and Gateway Wrangler dry-runs passed. The main Worker dry-run also reported existing duplicate `modes` keys in generated build output.
- No live Discord message or channel mutation was used as a test.

## Still blocked or not implemented

1. **Gateway intent retry:** The existing app's **Message Content Intent** setting is enabled. After PR #13 is merged and both Workers are deployed, authorized staff can ask GB-AI to reconnect the Gateway and verify `/health` reports `contentIntent=true`. Replies remain mention-based in guild channels and normal in DMs; unmentioned guild chat is intentionally not handled.
2. **Welcome experience:** Member-join events and server onboarding/Welcome-screen configuration are not implemented or verified. Discord server access is required to choose and configure the public Welcome destination; no verification or onboarding settings were changed.
3. **Roles and permissions, moderation, support workflows, Discord events, recurring weekly posts/slides:** These tools and workflows are not implemented. Security-sensitive role/permission and moderation actions must retain Founder approval.
4. **Acceptance test:** The requested category/channel organization and announcement workflow has not yet been executed against the live server. It requires the updated code to be released and an authorized staff identity linked to GameBattles.

The Gateway's online state proves its connection and heartbeat, not AI inference, linked identity, channel permissions, message-content access, or the unimplemented capabilities above.
