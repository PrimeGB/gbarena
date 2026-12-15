# Community Widgets — Audit & Roadmap

Status: v1 ladder widget implemented on branch `feat/community-widgets` (not yet merged).
Prepared 2026-12-15.

## Audit of existing implementation (2026-12-15)
- Only prior art: `GameBattlesPlayerWidget` props component defined inside
  `app/staff/gamebattles-widget/page.tsx` (Founder-gated staff preview, sample data,
  and its `.gb-widget` CSS classes were defined nowhere — preview rendered unstyled).
- No public `/widget` routes, no embed snippets, no widget data fetching existed.

## v1 implemented on this branch
- `app/components/GameBattlesPlayerWidget.tsx` — component extracted verbatim (props unchanged);
  staff page now imports it (behavior identical, still sample-data preview).
- `app/widget/widget.css` — scoped styles for widget routes only (no existing page styles touched).
- `app/widget/ladder/page.tsx` — live ladder rankings widget. Data: public `teams` table query
  (same source/filters as the public rankings pages: category/game/ladder equality,
  wins>0 or losses>0, order rating_points desc, wins desc, top 10). Params sanitized via
  `lib/widget.ts`. Branded header + link back to full ladders.
- `app/widget/page.tsx` — public gallery: live iframe preview, copyable embed snippet,
  labeled player-widget template preview.
- `lib/widget.ts` + `tests/widget.test.mjs` — param sanitization (slug regex, verified defaults
  call-of-duty/black-ops-6/team), URL/snippet builders, win-rate formatting.

## Privacy constraints (must hold for all future widgets)
- Public data only; respect `profiles.stats_public` (player widgets must not render private stats).
- Never expose linked gaming IDs, emails, or user ids in widget markup/data.
- Team/ladder widgets use the same public fields as the public rankings pages.

## Release audit additions (2026-12-15, Phase 4)
- **Embedding blocker found & fixed**: production sends global `X-Frame-Options: DENY`.
  `next.config.ts` now scopes framing: `/widget/:path*` omits XFO and uses
  `frame-ancestors *` (report-only CSP); all non-widget routes unchanged.
- **Team standings widget** (`/widget/team?team=UUID`): single public `teams` row +
  rank within its ladder (same ordering as rankings pages). UUID-validated param.
- **Recent results widget** (`/widget/results`): `matches` where `status="completed"`
  (status value confirmed in production match code), latest 10, winner/loser team names
  via public `teams` fields only.
- Ladder widget auto-refreshes every 60s; mobile CSS (≤480px) stacks stat grid.
- Embed snippets include `sandbox="allow-scripts allow-same-origin"` (required for the
  Supabase client's localStorage; frame is still cross-origin isolated by the sandbox).
- XSS: all params slug/UUID-validated; all data rendered as React text (no HTML injection);
  footer links are fixed https://gamebattles.app targets (team id UUID-validated).
- Caching/rate limiting: pages are static shells; data fetched client-side from Supabase
  REST (anon key, platform rate limits apply); no server endpoints added.

## Roadmap (remaining v2)
1. Player widget (`/widget/player?u=USERNAME`): resolve username → profile id; gates:
   `stats_public`; data: `gb_player_xp` RPC (xp), `gb_community_follow_counts` RPC (followers),
   wins/losses + recent results from the same public match sources the profile page uses
   (needs source audit — profile page is 2,500+ lines; do not guess).
2. Tournament bracket widget: needs a public bracket data source audit (tournaments tables/RPCs)
   before any implementation — do not duplicate tournament systems.
3. Generator UX: ladder picker on /widget (category/game/ladder selects from ladder catalog)
   producing the snippet without manual URL editing.

## Embed contract
`<iframe src="https://gamebattles.app/widget/ladder?category=…&game=…&ladder=…" width="100%" height="540" style="border:0;border-radius:12px" loading="lazy" title="GameBattles ladder rankings"></iframe>`
