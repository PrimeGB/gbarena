# GB-AI — Test-Only Migration Adaptations (FRESH Supabase project)

**Status:** PREPARED. Not executed. Production untouched.
**Scope:** Fresh/test Supabase project only. Never run these against production.

## Rules honored
1. Every original file in `supabase/migrations/` is **unchanged**.
2. These adaptations live in `supabase/migrations-test/` and are clearly marked
   `TEST-ONLY ADAPTATION — DO NOT RUN ON PRODUCTION` at the top of each file.
3. For the four required migrations, **all** schema, functions, triggers,
   enforcement logic, audit registration, and required operations are preserved
   **exactly**. The **only** change is in the trailing forum-announcement `DO`
   block: `if thread_id is null then raise exception ...` becomes
   `if thread_id is null then return; end if;` so a fresh DB with no
   `author='Prime'` pinned *Site Updates* thread does not abort the migration.

## Files
| Test file | Source (unchanged) | Nature |
|---|---|---|
| `20261114225000_immutable_team_founding.test.sql` | `20261114225000_immutable_team_founding.sql` | Required schema |
| `20261115023000_bf6_solos_tdm.test.sql` | `20261115023000_bf6_solos_tdm.sql` | Required schema |
| `20261126020000_bf6_team_ladders.test.sql` | `20261126020000_bf6_team_ladders.sql` | Required schema |
| `20261126050000_bf6_shared_team_ladder.test.sql` | `20261126050000_bf6_shared_team_ladder.sql` | Required schema |

## What is preserved verbatim in each
- **225000:** `teams.founder_id` column + comment, `gb_guard_team_founding()`,
  `teams_guard_founding` trigger, `owner_audit_sources` registration, `notify pgrst`.
- **20261115023000:** `match_map_pools` upsert, `gb_guard_bf6_solos()`, revoke,
  `zz_match_posts_bf6_solos` + `zz_matches_bf6_solos` triggers, `notify pgrst`.
- **20261126020000:** `gb_guard_bf6_team_ladders()`, revoke,
  `zz_match_posts_bf6_team` + `zz_matches_bf6_team` triggers.
- **20261126050000:** transaction + `share row exclusive` locks, pre-flight
  record guard, `gb_guard_bf6_team_scope()`, `zz_teams_bf6_shared_ladder` trigger,
  `CREATE OR REPLACE gb_guard_bf6_team_ladders()`, `commit`.

## What changed (only this)
- The trailing announcement `DO` block's missing-thread branch: `raise` → `return`.
  The announcement `UPDATE ... where ... not like ...` is untouched and remains
  idempotent; it simply no-ops when no thread exists.

## Not included here (intentionally)
The eight data/announcement/cosmetic-only migrations are **skipped** on a fresh
DB (no schema loss): `20261114230000`, `20261114222000`, `20261114223000`,
`20261114224000`, `20261114231000`, `20261114232000`, `20261124120000`,
`20261126040000`. `20261113061000_founder_role_wording.sql` runs unchanged
(all 23 guards verified to pass on an ordered fresh DB).

## Fresh-DB apply order (test project)
Run the standard ordered migration set, substituting the four files above for
their `supabase/migrations/` counterparts, and omitting the eight skipped
data-only migrations. Do not run both the original and the `.test.sql` version
of the same timestamp.

## Guarded runner (`run-test-migrations.ps1`)

`run-test-migrations.ps1` automates the apply against a **separate test project**
only. It contains no credentials, URLs, or secrets.

### Configure (environment only)
```powershell
$env:TEST_DATABASE_URL         = 'postgresql://postgres:<pw>@db.<TEST_REF>.supabase.co:5432/postgres'
$env:EXPECTED_TEST_PROJECT_REF = '<TEST_REF>'
```

### Preview, then apply
```powershell
# 1. Dry run: builds and prints the ordered set, changes nothing
.\run-test-migrations.ps1 -WhatIfOnly

# 2. Apply: prints the set, then requires you to type <TEST_REF> to proceed
.\run-test-migrations.ps1
```

### What it enforces
- Requires `TEST_DATABASE_URL` and `EXPECTED_TEST_PROJECT_REF`.
- Parses the DB host and requires it to contain `<TEST_REF>`.
- Hard-refuses the production ref `rnmpfswimtnwopnddwgt` (env or host).
- Verifies all four `.test.sql` copies exist; refuses if any replaced original
  or any of the eight skipped migrations is present.
- Prints the full ordered list (with per-file transaction mode) before running.
- Requires the operator to type the exact ref to continue.
- Halts on the first SQL error (`ON_ERROR_STOP=1` + exit-code check).

### Transaction handling (why not blind `psql -1`)
- Files with their own top-level `begin; … commit;`
  (`20261113060000`, `20261113062000`, `20261113063000`, `20261126050000` and
  its `.test.sql`) are run **without** `-1`, so their own transaction governs.
- All other files are wrapped in a single transaction via `-1`.
- No migration uses `CREATE INDEX CONCURRENTLY`, `ALTER TYPE … ADD VALUE`,
  `VACUUM`, or `REINDEX CONCURRENTLY`, so wrapping is safe.
- `CREATE EXTENSION`, `cron.schedule`, and `NOTIFY pgrst` are transactional and
  behave correctly inside the wrapper.

### Order of operations
The runner reads `..\migrations` (excluding the 4 replaced + 8 skipped), adds
the four `.test.sql` copies, and sorts by the 14-digit timestamp prefix, which
is chronological.