<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Kilo Working Rules (user-mandated)

## Do NOT change the look of things
- Never change logos, colors, themes, fonts, layouts, or visual design unless explicitly asked.
- Never replace or regenerate image assets (logos, icons, backgrounds) unless explicitly asked.
- When asked to "edit code", only edit code logic — do not touch styling, layout, or branding.
- The original logo files are `public/logo-emblem.png` (584,592 bytes) and `public/logo.jpg` (66,654 bytes). Do not replace these.

## No major changes without approval
- Do NOT make major visual, layout, or structural changes without showing the user what you plan to do first and getting explicit approval.
- This includes: new homepage sections, layout changes, logo swaps, theme changes, new columns/panels, redesigns.
- Show the plan, wait for approval, then implement.
- Minor code logic fixes, bug fixes, and backend changes do not need pre-approval.

## Homepage is off-limits for visual changes
- The homepage (`app/page.tsx`, `app/home/page.tsx`) uses a 2-column grid (`22.5% 1fr`). Do not add columns, sections, or components to it.
- Do not add activity feeds, new panels, or layout changes to the homepage.
- `MobileHome.tsx` must not get new sections added.

## Service worker cache
- When logo/image files change, bump `public/sw.js` CACHE version (e.g. `gb-shell-v5` → `gb-shell-v6`).
- If the page won't load after a deploy, the service worker is stale — tell the user to unregister it in DevTools → Application → Service Workers, or use incognito.

## Deploy workflow
- Always build first: `Remove-Item -Recurse -Force ".next-build"; npm run build`
- Check for errors: grep log for `Failed to compile|Type error|Error:`
- Commit, push, then deploy via Vercel API with `forceNew=1`.
- Poll `/v13/deployments/$id` until `READY`.
- Verify live with cache-busted requests.

## QA/test accounts
- QA accounts (`qa.*` usernames, `@mailinator.com` emails) must never appear in public listings.
- The `gb_is_qa_account()` DB function and `.not("username", "ilike", "qa.%")` filters handle this.
- Do not remove QA accounts from the DB — they are needed for testing.

## What IS allowed
- Editing code logic, fixing bugs, adding new pages/routes.
- Adding new backend logic (RPCs, migrations).
- Fixing broken functionality.
- Updating text/copy when explicitly asked.
- Adding new navigation links (not changing existing visual layout).
<!-- END:kilocode-working-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
