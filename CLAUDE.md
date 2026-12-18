# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Environment

This is a React-based fantasy football power rankings application built with
Vite, Tailwind CSS, and Supabase. It deploys as a **static bundle** — there is
no application server. GitHub Actions builds it and Cloudflare Pages serves it
(`.github/workflows/deploy-site.yml`; see "The site is built by GitHub, served
by Cloudflare"). The weekly ESPN sync runs as a GitHub Actions workflow
(`.github/workflows/sync-week.yml`) that Supabase's pg_cron dispatches on
schedule, not as an in-process scheduler — see "The crons are Supabase's
clock, GitHub's runners".

## Available Commands

### Development
- `npm run dev` - Start development server (opens on localhost:3000)
- `npm run build` - Build for production
- `npm run preview` - Preview production build locally
- `npm start` - Serve the built `dist/` statically (the Railway/Docker entry
  point; retired with Railway once ogjits.com points at Cloudflare Pages)

### Code Quality
- `npm run lint` - Run ESLint to check for code issues
- `npm run lint:fix` - Automatically fix ESLint errors
- `npm run type-check` - Run TypeScript checking without emitting files
- `npm run test:e2e` - Playwright smoke: every route at 375x667 and 1280x800,
  asserting no horizontal overflow, plus the projected, live and final states of a
  score against a fixed league. Needs a build first.
- `npm run check-css-tokens` - Assert the Tailwind theme layer reached the
  built CSS. Run after `npm run build`.
- `npm run check-mobile` - Grep guards for the mobile mistakes this codebase
  has actually made; each rule names the bug it prevents.
- `npm run capture-screens <dir>` - Shoot every tab at 375/768/1280 against a
  running preview server. For before/after comparison on CSS changes.

### Database
- `npm run db:push` / `db:push:dry` - Apply migrations in `supabase/migrations/`
  by hand (`--include-all`, so filename order wins over ledger order). The
  normal path is the merge; see "Migrations deploy on merge".
- `npm run db:diff` - Diff the local schema against the remote
- `npm run db:types` - Regenerate `types/supabase.ts` from the live schema

### Sync
- `npm run sync-week` - Sync the current week of the active season from ESPN.
  Zero arguments; pass `--dry-run` to resolve the target without writing.
- `npm run sync-schedule` - Import a whole season from ESPN (teams + games),
  then refresh the NFL calendar for the same year.
  The start-of-season job; zero arguments, `--dry-run` to plan without writing.
- `npm run sync-nfl-schedule` - Import the NFL calendar (`nfl_schedule`) from
  ESPN's public `proTeamSchedules_wl`. `[year]`, `--backfill` for 2020 onward,
  `--dry-run`. Both ESPN crons re-run it for the active season, so this is for
  a first import or a repair.
- `npm run sync-nfl-ratings` - Snapshot ESPN's Football Power Index into
  `nfl_team_ratings` for the current week. `[week]`, `--dry-run`. No
  `--backfill` — ESPN serves current FPI only, which is why the weekly
  snapshots exist. The weekly sync runs it as its `nflRatings` step.
- `npm run backfill-transactions` - Store every executed transaction
  (`transaction_events`) and re-derive the counts (`transactions`) for past
  seasons, through the sync's own `syncTransactions`. `[year]`, `--dry-run`;
  default is every completed season from 2020. Run on 2026-09-15, and again
  for every season on 2026-11-02 once trades were read from player cards.
- `npm run backfill-player-week-stats` - Store past weeks' `player_week_stats`
  and `team_week_lineups` through the sync's own `syncPlayerStats`.
  `[year] [week]`, `--dry-run`. Run once on 2026-09-15; see "Lineups and
  transactions go back to 2020".
- `npm run backfill-power-rankings` - Snapshot the weeks of a completed season
  that have no `power_rankings_history` row, through the historical
  calculator, as `backfill`. `<year>`, `--dry-run`; `--replace` rewrites every
  week so the season is one formula. Run for 2025 with `--replace` on
  2026-09-27; see "The franchise profile opens week by week".

- `npm run prune-player-week-stats` - Delete the `player_week_stats` rows ESPN
  does not report for a finished week, and nothing else. `<year> [week]`. It
  prints every row and writes nothing without `--apply`, the opposite of the
  scripts above, and refuses a week in progress or a row with a result. See
  "`player_week_stats` holds what ESPN reports".

- `npm run build-league-chat-db` - Rebuild the league chat's snapshot (one
  SQLite file of the league's history) and upload it to the private
  `league-chat` bucket. `--dry-run` to print row counts, `--out=FILE` to keep
  a local copy. The daily refresh and weekly sync run it; see "The league chat
  queries a snapshot".

- `npm run calibrate-outlook-spreads` - Print how far starters land from their
  projections, by position: the numbers behind the Pick'ems chips. Read-only, and
  they go in by hand; see "One matchup card, on every Pick'ems surface".

- `npm run autosub-watch` - Fire the autosubs that are due. `--dry-run` reads ESPN
  and changes nothing. pg_cron dispatches the workflow only when one is near
  kickoff; see "An autosub is a member's standing order".

### Utilities
- `npm run clean` - Clean build artifacts and cache
- `npm run check-bundle` - Assert no circular static imports between eager chunks

## Architecture Overview

### Core Structure
- **Main App**: `FantasyFootballApp.jsx` - Primary application component with tab-based navigation
- **Data Layer**: `services/db/` - one module per domain (`seasons`, `teams`,
  `divisions`, `rosters`, `players`, `playerWeekStats`, `games`, `rankings`,
  `schedule`, `nflSchedule`, `pickems`, `parlay`, `awards`, `playoffs`,
  `transactions`, `takes`, `history`, `users`, `espnMapping`, `leagueChat`,
  `franchiseProfiles`, `autosubs`, `liveScores`).
  **Write new data access here.**
  - `services/powerRankingCalculator.js` - Advanced ranking algorithms with configurable weights
  - `services/espnScheduleFetcher.js` - ESPN integration for schedule data
  - `services/espnRosterUpdater.js` - ESPN integration for roster updates
- **State Management**: `hooks/queries/` - TanStack Query hooks, one per domain.
  **Components read and write data through these, not through a shared
  instance.**
- **Components**: `src/components/` — **one tree**. The root-level
  `components/ui/` shadcn tree was deleted; `@/components/ui/*` resolves here.
- **One shell, one tree.** `src/components/mobile/` is gone, along with the
  user-agent sniffing that used to pick between two whole applications. Every
  component is responsive. See "Mobile is not a separate app" below.
- **Layout**: `src/components/layout/PageContainer.jsx` is the page gutter.
- **Tabs are routes** (`/rankings`, `/schedule`, …), not `useState`.
- **Viewer identity**: `user`, `isAdmin` and `teamOwnerNames` come from
  `useViewer()` (`src/contexts/ViewerContext.jsx`), not from props.

### Key Data Flow
1. Components call a hook from `hooks/queries/` (`useLeagueData`,
   `useViewedWeekRankings`, `usePickEmWeek`, …)
2. Those hooks call `getDb().<domain>.<method>()` from `services/db/`
3. `PowerRankingCalculator` processes team/game data using weighted algorithms
4. Mutations invalidate only the keys they changed — never refetch the league

### Working in `hooks/queries/`
- **Every query key lives in `keys.js`.** Never build one inline; the
  invalidation side has to be able to find it.
- Keys run general → specific (`['games', seasonId, 'week', 3]`) so a mutation
  can invalidate a whole domain by prefix.
- A mutation's `onSuccess` names the domains it actually changed. If you find
  yourself invalidating everything, the key design is wrong.
- **Week state:** `useActualWeek()` is derived from the season row and is
  read-only. `useViewedWeek()` is UI state the user owns. Neither writes to the
  other; do not add an effect that syncs them.

### Working in `services/db/`
- Every domain function takes a shared `ctx` (`{ client, seasonsCache, activeSeasonId }`) as its first argument. `getDb()` returns the same modules with `ctx` pre-applied for app code.
- `createClient()` is called in exactly one place, `services/db/client.js`. Never call it anywhere else — a second anon client is a second GoTrue instance fighting over the same session.
- Throw `DbError` (via `throwDbError`/`unwrap` from `services/db/errors.js`). Never swallow an error into `return []`; callers cannot tell that apart from an empty league.
- Log through `createLogger('db:<module>')`, not `console.*`. `debug`/`info` are silent in production.
- camelCase ⇄ snake_case conversion lives only in `services/db/caseMap.js`. Do not hand-write per-field maps; a test asserts every schema column round-trips.

### Critical Files
- `types/index.js` - Contains all data models, validation functions, and configuration constants including `POWER_RANKING_WEIGHTS` and `THRESHOLDS`
- `types/supabase.ts` - Generated from the live schema; regenerate with `npm run db:types`
- `FantasyFootballApp.jsx` - Main component with auth integration and navigation
- `services/db/index.js` - Data layer entry point (`getDb()`, `getContext()`)
- `hooks/queries/index.js` - Query layer entry point; all data hooks
- `hooks/queries/keys.js` - Every query key
- `utils/seasonConfig.js` - Single source for season dates, week math and deadlines

**Note:** `services/supabaseDataManager.js` and `hooks/useSupabaseFantasyData.js`
were deleted on 2026-08-06. Nothing should reference them.
`services/leagueHistoryManager.js` and `src/hooks/useLeagueHistory.js` were
deleted on 2026-08-18; see "League History reads the live schema" below.

### package-lock.json conflicts resolve themselves

The lockfile is generated, not written, and git merges it line by line like
prose. Any two branches that both touched dependencies conflict textually even
when they do not disagree — which is how a 150-file PR merges clean everywhere
except `package.json` and `package-lock.json`, repeatedly.

`.gitattributes` routes the lockfile to `scripts/git-merge-lockfile.sh`, which
discards both sides and regenerates from the merged `package.json`. That is the
only resolution that yields a graph npm would actually produce: hand-stitching
two resolved dependency trees can describe a tree npm would never generate, and
it installs fine right up until it doesn't. If `package.json` is *also*
conflicted the driver refuses and says so — the intent has to be settled by a
person before any generated file can be right.

The driver is defined in `.git/config`, which is not committed, so
`scripts/setup-git-merge-driver.sh` registers it from npm's `prepare` hook —
it runs on `npm install` and nobody has to know it exists. **Without that
registration the attribute points at nothing and git silently line-merges
anyway**, so if lockfile conflicts come back, check `git config --get
merge.npm-lockfile.driver` first.

`.github/dependabot.yml` is the other half: grouped, weekly updates so `main`'s
lockfile moves a few times a month instead of daily. Majors are neither grouped
nor ignored — they arrive as their own PR, which is what react-router 6→7
needed and did not get.

To resolve one by hand:

```bash
# settle package.json first, then
npm install --package-lock-only && git add package-lock.json
```

### Scripts write to production
Every script in `scripts/` guards its entry point (`import.meta.url ===
\`file://${process.argv[1]}\``), so importing one is safe — this was **not**
true before 2026-08-06 and an unguarded import ran a full production sync.
**Keep the guard when adding a script.**

`scripts/sync-week.js` is the weekly job. It takes no arguments: the active
season row supplies the season, week, playoff boundary and ESPN league. Every
step is an idempotent upsert against ESPN, so re-running a failed sync is the
fix. Each run writes a `sync_runs` row.

Its steps are **pickEmWeek** → rosters → **postseasonGames** → scores →
playerStats → **finalizePrev** → nflSchedule → nflRatings → **parlayGrades** →
transactions → snapshot. Scores
and playerStats read **one** ESPN fetch between them, so do not re-fetch inside
a step. **The rosters step also refreshes team identity** — `teams.name` and
`abbreviation` — through `upsertTeamsFromESPN`, from the `mTeam` view the
roster updater already fetches, before it writes a single roster. Managers
rename their teams mid-season, and until 2026-09-10 the only writer of the
name was the annual `sync-schedule`, so a week-3 rename stayed wrong on every
page until the following August. Both crons run this step, so a rename lands
by the daily refresh at the latest. `owner` is never overwritten there (see
below); a disagreement comes back as `teams.ownerConflicts` on the step's
`sync_runs` entry, which the Automations dashboard shows as a warning. The nflSchedule and nflRatings steps fetch separately and need no
cookies; nflRatings runs before snapshot on purpose, so the week's snapshot
ranks on fresh FPI. playerStats, finalizePrev, nflSchedule, nflRatings,
parlayGrades and transactions are non-fatal: a failure is recorded in
`sync_runs.steps` and the run continues, because losing the week's snapshot to
a player-data hiccup costs more than the missing rows.
Skip flags:
`--skip-pick-em-week --skip-rosters --skip-postseason-games --skip-scores
--skip-player-stats --skip-finalize-prev --skip-nfl-schedule --skip-nfl-ratings
--skip-parlay-grades --skip-transactions --skip-snapshot`, plus `--dry-run`.

**`postseasonGames` is the daily refresh's bracket pass.** ESPN draws each
postseason round after the previous one ends, which can be after Tuesday's run,
and the daily refresh skips `scores`. So in a postseason week, and only when
`scores` is skipped, this step runs the same `upsertEspnGames` with
`withholdResults: true` — rows and their types, never a score — and the
semifinal and final rows land the same day. It is non-fatal, and in the weekly
run it records `skipped: 'written by scores'`. Both it and `scores` read the
stored week back through `validatePostseasonWeek` and report what is missing;
see "A playoff game is a bracket game" below.

**Two writers ride along on existing steps.** `playerStats` (and so
`finalizePrev`) also writes the week's `team_week_lineups`, and `transactions`
also writes `transaction_events` from the same fetch. See "Lineups and
transactions go back to 2020".

**`pickEmWeek` opens the week's pick'ems.** It is the first step and needs no
ESPN call: `pickems.ensurePickEmWeek` creates the `pick_em_weeks` row for the
target week if none exists, through the same `create_pick_em_week` RPC the
admin button uses, sending no timestamps so the database derives the window
from the season's `pickem_*` columns. It runs first so an ESPN outage cannot
cost the league its pick'ems, is a no-op when the row exists (so the daily
refresh doubles as a retry), and skips playoff weeks like the roster step. Before 2026-09-03 this was an admin pressing a button every
Tuesday morning. **The cron has no `auth.uid()`**, so a week it opens has a
NULL `pick_em_weeks.user_id` — the column was NOT NULL until
`20260915180000_pick_em_weeks_user_id_nullable.sql`, and on 2026-09-15, the
first Tuesday the step had a row to create, that refused the insert and week 2
never opened while the run reported success. A column the service role writes
through a default of `auth.uid()` must be nullable;
`supabase/tests/database/pick_em_weeks_service_role.test.sql` asserts it.
**That migration merged on 2026-09-15 and was not applied until 2026-09-29**,
so week 3 failed identically and weeks 3 and 4 were opened by hand. Until
2026-10-08 a merged migration was not an applied one: migrations were applied
by hand through the Supabase MCP. `deploy-migrations.yml` now applies them on
merge — see "Migrations deploy on merge" — so after merging one, check that
run, or `supabase_migrations.schema_migrations`. Note the window still *opens* at `pickem_open_time`
(04:00 by default) while the row appears at the 05:00 run; nothing reads the
row in that hour, but a season that wants the two to coincide sets the open
time to 05:00.

**`finalizePrev` is why the week's real numbers exist at all.** The cron runs
Tuesday 05:00 ET (10:00 UTC, so 06:00 during daylight time — pg_cron has
no zones, and this is the hour that is never earlier than 05:00 ET) and
`deriveCurrentWeek` rolls over at Tuesday 00:00 ET, so
every scheduled run targets the week that has just *begun* — and `getSingleWeek`
filters ESPN's matchups strictly to that scoring period. Week N-1's actual
points, stat breakdowns and final scores were therefore never fetched by any
scheduled run: the lineups would have gone on showing seven-day-old projections
all season, and the parlay grader would have had nothing to grade. This step
re-fetches week N-1 and re-runs scores + playerStats over it, one extra ESPN
call on Tuesdays, through the same idempotent upserts. It sits *before* the
snapshot, because the ranking snapshot must see the finished week. It runs only
when the week was derived — an explicit `node sync-week.js 5` means week 5, and
quietly rewriting week 4 too would be a surprise.

`reasonToSkip` reports; it does not decide. **`--force` proceeds past a
returned reason** and logs it — for the days before week 1 when ESPN already
has rosters, projections and the NFL calendar but the season row still says
"not started". The missing-`start_date` case stays a throw and is *not*
overridable: forcing past it would not sync early, it would sync an arbitrary
week. Never set `--force` on the cron; the quiet out-of-season exit is the
whole point there.

### Migrations deploy on merge

`.github/workflows/deploy-migrations.yml` runs `supabase db push --include-all`
against the production project on every push to `main` that touches
`supabase/migrations/`. CI's `migrations` job is the other half: it replays
every file into a throwaway Postgres and runs the pgTAP tests on the PR, so a
migration is validated before it merges and applied the moment it does. Before
2026-10-08 every migration was applied by hand through the Supabase MCP after
merging, and twice one was not applied at all — the pick'ems `user_id` fix sat
unapplied for two weeks while every sync reported success.

- **The ledger is `supabase_migrations.schema_migrations`, and it holds
  exactly the repo's file versions.** The MCP had recorded its own apply-time
  versions, with 18 pre-squash versions still listed, which is why `db push`
  refused for two months. `supabase/repair/2026-10-08-ledger-matches-files.sql`
  rewrites it to one row per file, version and name from the filename — run
  once by hand in the SQL editor before the workflow's first run; it keeps
  the old rows in `supabase_migrations.schema_migrations_backup_20261008`.
  `supabase migration list --linked` should then show no gap on either side;
  a file with no row is pending and the next run applies it.
- **The workflow pins the CLI and says `--linked`.** On 2026-11-02 `version:
  latest` picked up CLI v3, whose `db push` targets a local stack by default.
  The merge of #147 failed with nothing applied, and the site deploy refused to
  go ahead of it, as it should. A dry run from a branch is how to move the pin.
  CI's `migrations` job pins the same version (since 2026-11-03), so what it
  replays is what the merge pushes; move the two together.
- **CI reserves Supabase's host ports before it starts anything.** Supabase
  binds 54320-54329 on the runner, inside Linux's ephemeral range
  (32768-60999), so an outgoing connection the job makes first, Docker pulling
  an image, can be handed 54322 and hold it. Then `start` fails with "address
  already in use" while nothing of ours is on the port (2026-10-26, and three
  times in 36 seconds on 2026-11-03), as did the shadow database's 54320 on
  `db diff` on the merge of #171. A re-run passed each time, and the site had
  deployed regardless, since `deploy-site.yml` waits only on the migrations
  deploy. `sysctl net.ipv4.ip_local_reserved_ports=54320-54329` takes the ten
  ports out of the pool; `start` and `db diff` also retry three times, tearing
  down what a failed try left, so a real migration error still fails, three
  times over.
- **`--include-all`, in the workflow and in `npm run db:push`.** The CLI's
  default pushes only files newer than the newest recorded version and errors
  on an older one, which is the shape of two PRs merging in the opposite order
  from when their migrations were written. With the flag every unrecorded
  file is applied in filename order. The consequence: a migration file on
  `main` *will* be applied by the next run, so a file nobody wants applied
  must not be there.
- **A version is the timestamp alone, so two files must never share one.**
  The ledger keys on it, and once one `20261008120000_*` is recorded the
  other reads as applied and is skipped without an error. Two PRs written
  the same day collide exactly that way — `matchup_facts` and `league_admins`
  did — and git sees two different filenames, so nothing conflicts. Check
  the version is unused on `main` before merging, and rename if it is not.
- **A migration is applied once, by the workflow, never also by hand.**
  Applying it through the MCP as well records a second version and the next
  push errors on it. If a change has to be live before its PR merges, run the
  workflow by hand pointed at the branch (*Run workflow* takes a branch, and
  has a `dry_run` option), or `npm run db:push` locally — both write the
  file's own version, so the merge's run then finds nothing pending.
- **Order with the bundle.** `deploy-site.yml` builds the bundle from the
  same push and, when the push carries a migration, waits for this workflow's
  run on that commit and deploys only if it succeeded. So the schema is live
  before the code that reads it. The reverse still needs care: members' open
  tabs run the previous bundle against the new schema until they reload, so a
  migration that removes or renames something the running bundle uses still
  needs the two-step — the additive migration in one PR, the code that
  depends on it in the next. (Railway, before this, built in parallel and
  nothing enforced the order.)
- **Secrets:** `SUPABASE_ACCESS_TOKEN` (a personal access token) and
  `SUPABASE_DB_PASSWORD` (the push connects to Postgres directly, so the
  service-role key the sync workflows hold is not enough). Missing, the first
  step fails naming them; nothing hangs on a prompt.
- **`20260808130000_drop_espn_staging.sql` is the one file deliberately left
  out of the ledger**, because it was never applied: `espn_matchups`,
  `espn_teams` and `espn_schedule_imports.raw_data` still exist live, and
  nothing reads them. It is pending, and the next run — or `npm run db:push`
  — applies it.

### The site is built by GitHub, served by Cloudflare

`.github/workflows/deploy-site.yml` builds `dist/` on GitHub's runners on
every push to `main` and uploads it to Cloudflare Pages, project `ogjits`,
with `wrangler pages deploy`. Cloudflare only stores and serves files; it
never builds.

That is the point. Until 2026-10 Railway built and served the site from each
push. On 2026-10-20 Railway paused builds for all customers. The Taunts merge
(#132) and its test fix (#134) landed during the pause and Railway dropped
both pushes. The site served the Oct 14 build for two days while the database
already had the Taunts migration, so every matchup fact linked to a Taunt
button the live bundle did not have.

- **Free, and both admins can be members.** Vercel was considered: its free
  Hobby plan has one owner and no team, and team access is paid.
- **Single-page fallback is Pages' default when the upload has no
  `404.html`.** Every path that is not a file serves `index.html`, as
  `serve -s` did. The workflow refuses to deploy a `dist/404.html`, which
  would turn the fallback off and 404 every route but `/`.
- **`public/_headers` sets the cache rules.** `sw.js` and the manifest get
  `no-cache`, so a member's phone picks up notification changes on its next
  load. `/assets/*` is content-hashed, so it is cached for a year. `serve`
  ignores the file.
- **ogjits.com keeps its address.** Push subscriptions belong to an origin,
  and so do Supabase's auth redirect URLs. A new hostname would mean every
  member turning notifications on again, so the move is DNS only. Pages needs
  the apex domain's zone on Cloudflare, so ogjits.com's nameservers move from
  Squarespace to Cloudflare. The zone holds an A record (Railway), an SPF
  `-all` and a DMARC reject, and no mail records.
- **Without `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` the run warns
  and skips** rather than failing, so `main` does not go red before the
  account exists. The first configured run creates the Pages project if it is
  missing. The build reads the same `VITE_SUPABASE_URL` /
  `VITE_SUPABASE_ANON_KEY` secrets CI uses.
- **A successful deploy can still serve the old build.** On 2026-11-02
  `56c5e5d4` was live by the Pages API and at its own URL, with `ogjits.com` and
  `ogjits.pages.dev` still on the previous build through two deploys and a
  rollback, until **Purge Everything** under the zone's Caching settings fixed
  it, though `cf-cache-status` read DYNAMIC and cache-busted requests were stale
  too. So compare the `assets/index-*.js` in the live page against the
  deployment's own URL before believing a run's green tick.
- **Undo is Pages' rollback**: Deployments → an earlier one → Rollback,
  instantly, without a build. A merge that never deployed is fixed by running
  the workflow by hand.
- **Before the DNS cutover, `ogjits.pages.dev` is the preview.** Sign in with
  a password there to check a release. Do not turn notifications on there:
  that subscribes a second origin, which the cutover leaves behind.
- **Railway stays until Cloudflare has served ogjits.com for a day.** Then
  remove the domain and service there, and delete the `Dockerfile`,
  `railway.json`, `npm start` and the `serve` dependency in a follow-up.

### Every PR gets a preview to try on a phone

`.github/workflows/preview-site.yml` builds each pull request on every push
and uploads it to Cloudflare Pages as a **preview**, at
`https://pr-<number>.ogjits.pages.dev`. It posts the link as one comment on
the PR (found by its `<!-- preview-site -->` marker and rewritten on each
push), so the address is the same for the life of the PR. This is the human
QA step before a merge: the iOS keyboard, Safari's toolbar and touch can only
be judged on a real phone, and until this a change reached a phone only by
merging.

- **`--branch=pr-<number>` is what keeps it off ogjits.com.** Only a deploy
  to the project's production branch, `main`, reaches the custom domain.
  Pages marks previews noindex.
- **It reads and writes the live database.** The build uses the production
  `VITE_SUPABASE_*` secrets, so a pick'em or take made on a preview is real.
  The build sets `VITE_PREVIEW_PR`, and `PreviewBanner`
  (`src/components/layout/`, over `src/utils/previewBuild.js`) says so above
  the app. Production leaves it unset and the banner renders nothing.
- **What a preview cannot show:** the PR's migrations (they apply on merge,
  see "Migrations deploy on merge") and its edge functions (deployed by
  hand). A PR that needs its own schema to work will fail on the preview
  where it reads it. A staging database is the fix if that starts to matter.
- **Sign in with a password there.** A magic link returns only to the
  redirect allowlist, which stays production-only (the 2026-09-04 audit).
- **No notifications on a preview.** A push subscription belongs to an
  origin, so `App.jsx` does not mount `NotificationsPrompt` when
  `PREVIEW_PR` is set.
- **It builds the PR's head, not the merge with `main`**: a conflicted
  branch has no merge commit, and the preview should show what the author
  pushed. One run per PR at a time; a newer push cancels the one in flight.
- **Skipped without the Cloudflare secrets, and for a fork's PR** (GitHub
  gives a fork no secrets). Dependabot's PRs get none either, so they skip.
  *Run workflow* with a PR number redeploys one by hand.

### The crons are Supabase's clock, GitHub's runners

Neither ESPN workflow has a `schedule:` trigger, and that is on purpose.
GitHub's cron is best-effort, and through September 2026 it started the
daily refresh (16:40 UTC) **112-335 minutes late** — on every game Sunday it
landed during the early games it exists to precede — and the weekly sync
(Tuesday 10:00 UTC) 241-286 minutes late. The run was *created* that late,
so no runner, queue or concurrency setting could get the time back.

`20260929120000_cron_dispatch_workflows.sql` moved the clock: two pg_cron
jobs, named for the automations (`weekly-sync`, `daily-refresh`), call
`private.dispatch_github_workflow(file)`, which POSTs GitHub's
`workflow_dispatch` API through pg_net. A dispatch starts within seconds.
Everything else — the secrets, the Actions log, the `espn-write`
concurrency group, `scripts/sync-week.js` — is unchanged.

- **The dispatch sends `inputs.trigger = 'cron'`,** and each workflow passes
  `--manual` only when that input is not `cron`. Every run is a
  `workflow_dispatch` now, so `github.event_name` can no longer tell a
  person from the clock; without the input every run would log as manual and
  the dashboard, which counts only `trigger = 'cron'` runs toward a slot,
  would call every slot missed while every run happened.
- **The token is a fine-grained GitHub PAT** scoped to this repository with
  *Actions: read and write*, stored in Vault as
  `github_actions_dispatch_token` — never in a migration or the repo. Missing,
  the function raises and `cron.job_run_details` records it. Expired or
  revoked, it does *not* raise (pg_net is asynchronous): GitHub's 401 sits in
  `net._http_response` for six hours, and the dashboard's "missed" warning
  after the thirty-minute grace is the durable signal. A 422 there means the
  workflow on `main` lacks the `trigger` input.
- **`private`, not `public`,** because PostgREST exposes `public`, and
  nothing the anon key reaches should be able to start a production sync.
  Execute is revoked from `public`, `anon` and `authenticated` as well.
- **A schedule lives in two places:** the pg_cron job (`cron.schedule` upserts
  by name, so a new migration re-schedules) and `schedule` in `AUTOMATIONS`
  (`automationCatalog.js`), which is how the dashboard knows what a slot is.
  `supabase/tests/database/cron_dispatch.test.sql` pins the former to the
  values the latter holds; change all three together.
- **pg_cron runs in UTC** (`cron.timezone` is GMT on Supabase), as GitHub's
  cron did, so the "never earlier than 05:00 ET" and "never later than
  12:40 ET" reasoning on each workflow is unchanged.

### One path from ESPN into `games`
`services/db/games.js::upsertEspnGames` is the only writer of ESPN schedule
data, used by both `sync-schedule` (whole season) and `sync-week` (one week).
The planning is pure and lives in `services/espnGameMapper.js`. Two rules it
enforces, both load-bearing:

- **`type` is written on insert and never on update**, so the hand-corrected
  2025 postseason types, and the 2020-24 types derived from the bracket, survive
  every sync. Two narrow exceptions, both in the planner: a postseason matchup
  ESPN has not tiered yet (`playoffTierType` NONE in a week after the regular
  season) is **held back** — reported as `untyped`, inserted by the next run —
  rather than inserted as `regular`, which it could never leave; and a stored
  row typed `regular` in a postseason week is corrected once ESPN tiers it. No
  hand correction is ever `regular` in a postseason week, so neither can undo
  one.
- **A `hand_entered` row is never patched.** `games.hand_entered` marks the
  league's own result for a game ESPN does not have — today exactly 2024 week
  1, played before the league was wiped and restarted on ESPN, so the
  restarted league's week 1 describes different matchups. The planner claims
  the row and changes nothing on it: no score, pairing, week or ESPN id. The
  seven results are written out in
  `20260915160000_hand_entered_2024_week1.sql`, which restores them if
  re-applied and raises unless all seven are present.
- **Derived columns are never written.** The `before_game_update` trigger
  computes `winner_team_id`, `loser_team_id`, `is_tie`, `point_differential`,
  `is_blowout`, `is_close` and `completed_at`; `is_completed` is generated.
  Sending `completed_at: null` would make the trigger re-stamp it with the
  import time.

**A playoff game is a bracket game.** Every postseason game is typed in 2025's
vocabulary: `playoff_first_round`, `playoff_semifinals`, `playoff_championship`,
flat `playoff` for placement games between bracket teams (3rd, 5th), and
`playoff_consolation_*` for everything else. `v_game_results.is_playoff` is
`playoff%` but not `playoff_consolation%`, and `is_consolation` is the rest —
so `v_team_standings.playoff_*_played`, `v_head_to_head.playoff_*`,
`finalize_season`'s playoff W/L and the record book all count bracket games
only. Before `20260915120000_postseason_bracket_repair.sql` every pre-2025
postseason game was flat `playoff`, a consolation win read as a playoff win,
and the 2021 and 2024 brackets were flagged wrong (six teams in each were in or
out of the bracket against the games they played). That migration derived the
bracket from the game graph — finalists from `playoff_finish`, semifinalists as
whoever a finalist met the week before, round-1 losers as whoever a
semifinalist beat before that — retyped 2020-24, fixed the flags and finishes,
and refuses to commit unless every completed season has a six-team bracket with
balanced W/L.

Going forward `resolveGameType` does the typing from ESPN's tier, and
`validatePostseasonWeek` (`services/espnGameMapper.js`) checks each stored
week's shape: round 1 has two first-round games (and from 2026 two `bye` rows),
round 2 two semifinals, round 3 one championship, and no postseason game is
`regular`. The sync reports it per run and `getAutomationHealth` runs it over
every elapsed postseason week (the week in progress only for `regular`), which
is what raises the Automations dashboard's `postseason-week-N` warning.
`PlayoffsBracketAdmin` finds the first postseason week from
`regularSeasonWeeks`, not a hardcoded 15.

**`teams.owner` follows the same insert-only rule**, in
`services/db/teams.js::upsertTeamsFromESPN`. ESPN owns a team's *name* and
abbreviation, which change most years and mean nothing to anything else here;
it does not own the owner past the insert. `teams.owner` is this league's
cross-season identity key — `getTeamOwnerNames` / `isUserATeamOwner` decide from
it whether to unmask the league for a viewer, and `utils/parlayDivisions.js`
seats a member's TD parlay pick by it — so an overwrite is not a cosmetic
respelling, it drops that member out of both. ESPN's copy is a display name its
manager types however they like: on 2026-09-01 it carried "Aashish Gatmaneni"
against the league's corrected "Aashish Gatamaneni", and the annual run would
have put the misspelling back with nothing in the log to say so.

**Known misspellings are resolved before any of that, in one place.**
`utils/ownerAliases.js` holds `OWNER_ALIASES` (ESPN spelling → league
spelling; today the one entry is "Aashish Gatmaneni" → "Aashish
Gatamaneni"). `extractOwnerInfo` in `utils/ownerUtils.js` — the single
function every ESPN reader gets an owner name from — returns
`canonicalOwnerName`, so the misspelling never reaches a table; and every
comparison (`buildTeamIndex`, `sameOwner`, the client's
`normalizeOwnerName`, `findMatchingTeam`) compares on `ownerKey`, so a
misspelling already stored or typed as a display name still matches. The
transactions rows that carried the ESPN spelling for 2020-26 were repaired by
`20260910160000_owner_alias_gatamaneni.sql`. A new alias is one line in the
map; never special-case a name anywhere else.

A *blank* stored owner is still filled — a gap, not a disagreement, the same
rule as the `espn_team_id` backfill beside it. A real divergence comes back as
`ownerConflicts` and `sync-schedule` prints both spellings, exactly as it does
`gameResult.conflicts`: a manager who respelled themselves needs nothing done, a
franchise that genuinely changed hands needs `teams.owner` edited, and only a
person can tell those apart. Note the interaction with the matcher below — the
owner fallback compares against the *league's* spelling, so a diverged team with
no `espn_team_id` would be inserted twice rather than found. Every team carries
an ESPN id today and the backfill keeps it that way.

Rows are matched to ESPN by `espn_matchup_id`, falling back to the same week
plus the same pair of teams in either order — that fallback is what adopts rows
created before ESPN ids were stored instead of duplicating them. The ESPN
staging tables (`espn_teams`, `espn_matchups`) and `assign_schedule_to_season`
were deleted on 2026-08-08; `espn_schedule_imports` remains as the import log.
The browser cannot start an import — ESPN needs cookies only the scripts have.

### The live week is one shared snapshot

Fantasy scores are written once a week, so from Thursday's kickoff to Tuesday
morning every surface used to show projections. `supabase/functions/live-scores`
closes that gap. Every browser asks the function, never ESPN. It answers at once
from one row per (season, week) in `live_week_snapshot`, and while a game is on it
refreshes that row behind the answer, at most every 15 minutes, so ESPN hears from
us once however many people are watching, and not at all on a day with no game.

**Nothing writes `games`, and nothing may.** `games.is_completed` is generated from
the two scores and the triggers roll standings from it, so a partial score there
would complete the game, move the standings and feed the parlay grader. The Tuesday
sync stays the only author of a result, and the table can be dropped with no effect
on anything official.

- **The precedence is official, then live, then projected, in one file:**
  `utils/liveOverlay.js`. `joinLiveWeek` drops a game with a score, lineup and all.
  `overlayGame` puts a live side on `game.live` and never touches `team1Score`,
  because that field is what every surface takes to mean a result. The one
  exception is `applyLiveScores`, a copy for the standings drawer's Live view.
- **`useLineupsForWeek` is where the overlay is applied.** Anything that reads
  lineups through it goes live for free, and `live` comes back beside the rows for
  what rows cannot carry: each game's score and projection, and the snapshot's age.
  `useCurrentLineups` on its own skips the overlay. The old research panel called
  it directly, and stayed on projections while Schedule went live.
- **ESPN's score fields are not what they look like.** `totalPoints` reads 0 until
  a week settles. `totalPointsLive` is the score so far, and equals the starters'
  `appliedStatTotal` exactly. `totalProjectedPointsLive` is ESPN's live projection.
  A week that has not begun has only the pregame `totalProjectedPoints`. All
  measured on 2026-11-02, mid-week; see `liveFigures` in
  `services/espnScheduleFetcher.js`.
- **The rosters go through the sync's own `mapMatchupRosterEntries`,** so an actual
  is still null until there is a stat line: a 0 before kickoff stays a projection, a
  0 at halftime is a real 0 so far. `mapLiveLineups` adds one thing the sync never
  needs. A player whose NFL game has finished with no stat line was inactive, so his
  0 is a result now, and ESPN's live total already counts it.
- **Whichever lineup was read last decides who is in it.** A snapshot's lineup beats
  `rosters` only when it is newer than that roster sync (`overlayTeam` compares
  `refreshedAt` with each row's `updatedAt`). That is what shows a 12:55 lineup
  change from the first refresh after it, and stops Thursday's snapshot standing over
  Friday's waivers until Sunday. Points are the snapshot's either way.
- **Windows come from the calendar.** `services/gameWindows.js` opens one window per
  Eastern day with a game, from its first kickoff to four hours past its last, so
  Wednesday, Friday, Saturday and London games need no rule of their own. A
  `start_time_tbd` row is skipped, because its time is ESPN's placeholder. A week
  with no kickoffs on file is unknown, and falls back to the usual Thu/Sun/Mon slots.
  `parlay-live` reads the same windows at the same 15 minutes.
- **The claim is one atomic statement.** `claim_live_week_refresh` checks the claim
  and `refreshed_at` together, because a refresh that has just finished has released
  its claim and a viewer who read the old row a moment ago would otherwise spend a
  second call. A failed refresh keeps its claim, so a dead cookie costs one attempt
  per `LIVE_RETRY_AFTER_MS` (5 minutes), not one per viewer. Service role only.
- **The client polls on `windowOpen` as well as `live`.** The first viewer of a
  Sunday is answered from Thursday's row while the refresh runs behind that answer,
  and polling on `live` alone would stop there. Past the window, a row that still
  says a game is on takes one more look, so a game in overtime is not left a quarter
  short. `LIVE_TAIL_MS` (6 hours) ends that, because a failing refresh never writes
  `live = false`.
- **`canBeLive` keeps it off history:** only this week, or last week until Tuesday's
  sync lands (the week rolls over at 00:00 ET and the sync runs at 05:00), and only
  while one of its games has no score. The function is public, so it will not
  refresh any other week, whatever it is asked.
- **Live is a third claim** in `ui/player-points.jsx`, neither a result nor a guess.
  `lineupTotal` adds `scored`, `yetToPlay` and `liveState` (`playing`, `between`,
  `done`), but only to rows the overlay has touched, so nothing else changes shape.
  `between` reads "so far": a dot pulsing through a Saturday would claim a game
  nobody is playing. Schedule's badge reads Live, In progress or Unofficial.
- **`getLiveWeek` degrades instead of throwing,** like `parlay.getLiveStatus`. This
  is an overlay, and with it gone the page shows what it showed before there was one.

**Deployed by hand, and it bundles `services/`.** A change to `liveScores.js`,
`gameWindows.js`, `espnPlayerStatsMapper.js` or `espnScheduleFetcher.js` does not
reach the function on merge. Redeploy `live-scores` (and `parlay-live` for
`gameWindows.js`) with `--no-verify-jwt`. The function holds its own `ESPN_S2` and
`ESPN_SWID`, set with `supabase secrets set`, separately from the Actions secrets,
so a yearly cookie change means both. **A GET is the check:** which secrets it can
see, and whether ESPN serves Supabase's egress. Settings → Automations shows the
newest snapshot, its age and the last error.

### The power ranking is roster-aware
`services/powerRankingCalculator.js` scores ten components, each normalized
0–100 **across the league**, combined with `POWER_RANKING_WEIGHTS`. Rules that
are load-bearing:

- **A component that cannot be computed is `null`, never 0.**
  `combineWeightedComponents` drops nulls and divides by the surviving weight,
  so a 2025 season (no player data) ranks on its five team components instead of
  being dragged toward zero by the four it cannot compute. Returning 0 for
  "unknown" is the bug this design exists to prevent.
- **Everything is synchronous.** The old `calculateTeamStrength` was `async` and
  was summed synchronously, so strength of schedule was adding Promises.
- **`week < viewingWeek` everywhere**, including the all-play pool. A historical
  view must not see a week the user has not navigated to.
- Roster components (`rosterStrength`, `lineupEfficiency`) come from
  `player_week_stats`, which starts with the 2026 season. `futureStrength` is
  live-view only — nobody archived last month's projections, so producing one
  for a past week would be fabrication.
- **All three schedule adjustments point the same way: tougher opponents score
  higher.** That is the opponent multiplier inside `record` (past opponents),
  `leagueSos` (remaining fantasy opponents) and `nflSos` (the starters'
  remaining real-NFL opponents, by FPI). The first two used to disagree, which
  made the same schedule simultaneously an excuse and a penalty, and let an
  easy run-in flatter a mid-table team. Do not invert one without inverting
  all three.
- **`nflSos` reads `nfl_schedule` + `nfl_team_ratings`** and is live-view-only,
  like `futureStrength`. A missing calendar row is *unknown* and a bye row is
  skipped, never scored — a bye's output loss is already priced into ESPN's
  projections, which is also why `byeExposure` rides along at zero weight as a
  diagnostic instead of being a penalty.

**Playoff odds read 100 only when clinched and 0 only when eliminated.**
`services/playoffOddsCalculator.js` simulates the rest of the regular season
(`SIMULATIONS` seeded runs; each team scores from a normal around its own
average regressed `PRIOR_WEEKS` weeks toward the league's, both calibrated on
2020-25) and awards the field by the same rule `computeSeeds` uses (top three
per division through 2025). `mathematicalStatus` then decides certainty:
every outcome when ≤ `EXACT_OUTCOME_LIMIT` games remain, an independent bound
before that, with any tie on record resolved against the team for a clinch
and for it for an elimination, because points for is still to be scored.
Everything else is held to 1-99. It replaced a heuristic whose clamp put 1-0
teams at 100% after week 1. Records are rebuilt from `games` before the
viewed week, so a past week shows the odds as they stood then.

**`player_week_stats`** is one row per player per week: team, lineup slot,
whether they started, actual and projected points. It is the grain neither
`players` (a global last-write-wins snapshot) nor `rosters` (wiped every sync)
can express. `services/db/playerWeekStats.js` is the only writer, fed by the
pure `services/espnPlayerStatsMapper.js`, and the unique key
`(season_id, week, player_id)` is what makes a re-run idempotent. The data costs
no extra ESPN request: the sync's scores step already fetches
`rosterForCurrentScoringPeriod` and used to discard it.

**`actual_points` is null until there is evidence the game was played.**
ESPN reports `appliedStatTotal: 0` for every player from the moment a week
opens, days before kickoff, and a 0 stored as an actual is a *result* to every
reader — `ui/player-points.jsx` shows a bare "0.0" where the labelled
projection should be, and `utils/lineupTotals.js` calls the team total final.
On 2026-09-04, four days before the season, that put zeros beside every starter
on Schedule and in the pick'ems research panel while Teams (which reads
`players.projected_points` alone) showed the projections. So
`espnPlayerStatsMapper.js::findActualPoints` takes the total only when ESPN
has settled the matchup (`espnWinner` is not `UNDECIDED`, via
`isMatchupDecided`) or has a per-category stat line for the player
(`findStatBreakdown` non-null). A settled week keeps its genuine zeros — the
inactive starter ESPN's matchup score counted as 0 — and mid-week the Thursday
starter's actual is in while the Sunday starter's is still "proj". The rule
lives in the mapper and nowhere else: a read-side guard would be a second
definition of what a result is. The 231 week-1 rows written before this rule
were repaired by hand with `actual_points = null where actual_points = 0 and
stat_breakdown is null`; the sync rewrites them on the next run anyway.

**`player_week_stats` answers past-tense questions only.** It is a historical
fact table the weekly cron writes once, so between two syncs it describes a
roster that has since taken waivers, made trades and changed its lineup. "Who
started in week 6" is its question; "who is starting this week" is not. The
pick'ems research panel asked it the second one and, measured on 2026-08-31,
named 122 of its 125 starters wrongly — its newest rows were from 2026-08-18,
before the draft, while `rosters` had been rewritten that same day.

Anything present-tense reads `rosters`, which is deleted and reinserted per
team on every sync and so is a true snapshot of now.
`services/db/rosters.js::getCurrentLineupsForWeek` is that read: roster
membership and lineup slot from `rosters`, then points layered on in order of
what they know — this week's actual, this week's projection, then
`players.projected_points`, which the same roster sync refreshes and is what a
player added since the last week-stats write has instead of nothing. A starter
with no figure still renders, with a dash; hiding them is how the stale view
managed to look complete while being wrong.

`.github/workflows/daily-refresh.yml` is the other half. The weekly sync
writes `rosters` once, Tuesday 05:00 ET, but managers change lineups right up
to kickoff and waivers clear on Wednesday, so a present-tense refresh runs
**every day at 16:40 UTC** — 12:40 PM ET under daylight time, 11:40 AM ET
after, never later than twenty minutes before the early Sunday kickoffs. It
runs `pickEmWeek`, rosters, nflSchedule, `parlayGrades` and **transactions**, and passes
`--skip-scores --skip-player-stats --skip-finalize-prev
--skip-nfl-ratings --skip-snapshot`, which skips the matchup fetch entirely.
**It never writes a result**: scores, the finished week's player stats and
the ranking snapshot are weekly facts that standings, rankings and the parlay
grader assume move once, on Tuesday. It shares the `espn-write` concurrency
group because the weekly sync's own roster and transaction steps write
exactly what it writes, and it passes `--manual` only on a button press so
`sync_runs.trigger` tells a scheduled run from a person.

Verified against the live league: this league starts QB/2RB/2WR/TE/FLEX/D/ST/K,
which is what `OPTIMAL_LINEUP_TEMPLATE` encodes, and summing a team's starters
reproduces ESPN's own matchup score exactly. **Nine is a ceiling, not a count:**
a manager can leave a slot empty, and GrandPinto started six in 2026 week 6,
which is all ESPN reports and sums to the 79.78 they scored.

**`player_week_stats` holds what ESPN reports, and a row it stops reporting is
removed.** The sync writes a week twice, its rosters and projections on the
Tuesday it opens and its results on the Tuesday after, and an upsert can only
touch the players it names. So a player dropped between the two kept Tuesday's
row: `started = true`, a projection, no result, in a lineup ESPN says he was
never in. A benched player was never affected, since he stays in the payload
and is rewritten. `findLeftBehindRows` (`services/db/playerWeekStats.js`) now
finds those rows at the end of every `upsertPlayerWeekStats`, and they are
deleted there, so `playerStats` and `finalizePrev` both report `removed` on
their `sync_runs` entries.

- **What it cost.** Through week 7 of 2026, 190 rows (81 started, 109 bench)
  and 57 team-weeks with extra starters. Each left-behind row is a phantom
  starter on Schedule's lineups, the franchise week view, a player's sheet and
  the chat's `lineups` table, and a starter with a projection made
  `lineupTotal` call 56 finished team-weeks projected, up to 26.36 points high.
  It also stopped the grader's recovery of a dropped player (below): a row with
  no breakdown is a row, so no fetch was made and the pick would stay pending.
  Nothing that sums actuals noticed, because a left-behind row has none: the
  ranking components, `team_week_lineups` (built from the mapped rows, not the
  stored ones) and the record book were all right throughout. That is why it
  took a calibration script to find it.
- **Compared across the whole payload, kept per team.** A player reported on
  another team has been moved by the upsert, not left behind. Only a team the
  payload has rows for can lose one: a side with no roster is ESPN not knowing,
  so 2024 week 1, which ESPN has no rosters for, stays as it is. It goes off what
  ESPN reported rather than what the upsert accepted, so a row skipped for its
  own reasons is never read as dropped.
- **It runs last and counts what the database deleted**, because a delete RLS
  refuses reports success. A payload that somehow lost a player costs a row
  until the next run writes it back.
- **`prune-player-week-stats` removes the rows from before this existed**, and
  deletes only: re-running `backfill-player-week-stats` would rewrite every other
  row of the week, and it does not stop at the week in progress.

### Takes are enforced by the database, not the UI

`takes` + `take_participants` are the predictions board. Every rule about who
may do what lives in RLS and two triggers, because the anon key reaches
PostgREST directly and a rule that only exists in a component is not a rule:

- **The author may edit the body and nothing else, for 72 hours, while
  ungraded.** The window is the `takes author edit` policy; "body only" is
  `takes_guard_author_update()`, which exists because a `WITH CHECK` clause
  sees `NEW` and cannot compare it to `OLD`. It guards on
  `can_write_league()`, not `is_admin()` — the service role bypasses RLS but
  *not* triggers.
- **`edited_at` is stamped by `set_take_edited_at()`**, not sent by the client.
  `updated_at` cannot stand in: admin resolution touches it too.
- **`takes_resolution_check` ties `status <> 'pending'` to a non-null
  `resolved_at`**, so grading and reopening must move both columns in one
  statement or be rejected.
- **`removePlusOne` filters on `user_id` as well as `take_id`.** That is not a
  duplicate of RLS: the admin holds a `FOR ALL` policy, so without the filter
  their own withdrawal would delete every co-sign on the take.
- `src/components/takes/milestones.js` mirrors those windows for the UI's
  benefit — showing a button whose only outcome is an error is the bug it
  prevents. Changing a policy means changing the mirror.

**A Hell Nah closes three days after the take last moved, both ways.**
`20260917120000_takes_hell_nah_window.sql` adds
`now() < coalesce(edited_at, created_at) + interval '72 hours'` to
`take_participants insert own` *and* `take_participants withdraw own`, and the
pair is the point: a window that shut for joining but stayed open for leaving
would let the side with something to lose step off once the football had
answered the question. Before it, a take resolving at the end of the season
took fresh fades in December and released them just as late.

- **The clock runs from the edit, not from the posting.** `set_take_edited_at()`
  stamps `edited_at` only when the body or the wager actually changes, so a
  grade or a milestone move reopens nothing — but a reworded take is a
  different sentence from the one people faded, and everybody, including those
  already on it, gets three days on the new wording.
- **The admin is untouched.** `take_participants admin write` is a separate
  permissive `FOR ALL` policy and permissive policies OR together, so a genuine
  mistake stays fixable on a take of any age without a migration.
- `FADE_WINDOW_MS`, `fadeDeadline`, `canFade` and `canWithdrawFade` in
  `milestones.js` are the mirror; `supabase/tests/database/take_hell_nah_window.test.sql`
  is what makes the rule true. Note the withdraw half cannot be asserted with
  `throws_ok` — a DELETE that RLS refuses matches no rows and reports success.
- **Recreating either policy means re-copying `is_approved_member()`.** Both
  carry it since `20260903120000_member_approvals.sql`, and a policy is
  replaced whole rather than amended, so the clause easiest to lose while
  rewriting for something else is the one added last.

**Hell Yeah is the other side, and it is a row in the same table.**
`20260918120000_takes_hell_yeah.sql` adds `take_participants.side` (`'nah'` /
`'yeah'`) and `take_participants.wager`. At its core a Hell Yeah is support —
"good call" — and it can be said of any take, staked or not, **at any time
before the take is graded**. Inside the take's window, a Hell Yeah opens
`HellYeahDialog`, which asks whether the backer wants to add a stake of their
own; it is labelled optional, blank means none, and "Just Hell Yeah" is a
button of its own. After the window there is nothing to ask, so the Hell Yeah
lands on the click.

- **A backer's stake binds only the Hell Nahs who accept it** — see "A Hell
  Yeah stake is an offer" below. Nobody else owes anybody over it.
  `fadeTerms` is still the author's stake alone; the backers' terms are said
  where a Hell Nah answers them. A staked Hell Yeah is still allowed on an
  unstaked take: with no Hell Nahs it binds nobody.
- **One side per member.** The existing UNIQUE (take_id, user_id) now means
  that; switching sides is a withdrawal and a fresh row.
- **The window binds the stake, not the Hell Yeah**
  (`20260919120000_takes_hell_yeah_any_time.sql`). A plain Hell Yeah is open
  until grading, to give and to take back. A *staked* Hell Yeah keeps the
  72-hour window both ways, exactly as a Hell Nah does: it can only be given
  inside the window, and it cannot be withdrawn once the window has closed. The
  insert policy's wager clause is per side: a Hell Nah needs `takes.wager`; a
  Hell Yeah needs nothing. `take_participants_wager_check` keeps a stake off a
  Hell Nah. `canStakeHellYeah` is the window's mirror, and it decides whether
  the dialog opens.
- **`side` defaults to `'nah'` for the rollout**, because a browser still on
  the previous build sends no side and every row it writes is a Hell Nah. The
  client sends `side` explicitly, and `sideOf` reads a missing side as `'nah'`.
  **Apply the migration before deploying the bundle**: the board's select names
  the new columns.
- The log writes `backed` / `unbacked`, with the stake in `changes.wager.to`.
  `log_take_participant_event()`'s "could a member have done this" now carries
  the window clause too, which the Hell Nah window migration had left out.
- `canHellYeah`, `canStakeHellYeah` and `canWithdrawHellYeah` in
  `milestones.js` are the mirror; `supabase/tests/database/take_hell_yeah.test.sql`
  is what makes it true. Every Hell Yeah routes through `requestHellYeah` in
  `useTakeActions`, for the reason every Hell Nah routes through `requestFade`.

**A Hell Yeah stake is an offer, and each Hell Nah takes it on or not**
(`20261010120000_take_stake_responses.sql`). Until 2026-10-10 a backer's stake
was a show of confidence nobody owed. Now each Hell Nah on the take is asked
whether they accept it, **and decides for themselves**: one who accepts owes
the backer their stake too if the take hits, and the backer owes them if it
misses; one who declines is in on the author's stake only. **If no Hell Nah
accepts, the backer's stake is null.** The take's own stake is never affected.

- **One answer per (staked Hell Yeah, Hell Nah), in `take_stake_responses`,
  and it is final.** `accepted` or `declined`; no member UPDATE or DELETE
  policy. The insert policy is the rule: your own row, you hold a Hell Nah on
  the take, the take is ungraded, and the Hell Yeah is under 72 hours old.
  The answer points at the Hell Yeah *row* (`hell_yeah_id`, cascading), so a
  backer who withdraws and re-stakes makes a fresh offer.
- **Nobody's answer binds anybody else.** An earlier draft of this feature
  required every Hell Nah to agree, with one no voiding the stake and a
  join-means-accept trigger to stop latecomers vetoing it; the league chose
  per-person instead, and both mechanisms went with it. Saying Hell Nah
  accepts nothing: a newcomer is asked like everybody else while the stake is
  open (`HellNahDialog` mentions open stakes, but stays skippable).
- **The state is derived, never stored.** `stakeStatus` in `milestones.js`
  returns `acceptedBy` / `declinedBy` / `waitingOn` and a state: `in_play`
  (at least one yes), `waiting` (no yes yet, somebody can still answer),
  `unopposed` (no Hell Nahs yet, still open), `off` (no yes and nobody can
  answer any more — all declined, 72 hours passed, or graded). **Silence is
  a no.** Faders join and leave; a stored status would need triggers on two
  tables to stay true.
- **The Hell Nahs are asked by push**, topic `takes_stakes` ("Hell Yeah stakes
  to accept", on for every device already subscribed). The `backed` event
  that already tells the author now also plans one to every Hell Nah who has
  not answered: *"Do you accept Jo's Hell Yeah? … Accepting means you'll have
  to pay out to Jo as well if it hits. It's your call."* It opens the take,
  where `StakeRequestPanel` asks the same question (`stakeRequestTerms`,
  `STAKE_AGREEMENT_RULE`) with Accept / Decline, each confirmed in a dialog.
  The card shows a "Do you accept it?" line; each backer's line in the sheet
  says who is in on it, who declined and who can still answer.
- **`notification_log` is unique on `(take_event_id, kind)` now**, not on the
  event: one `backed` event is two audiences, each sent once. The inputs
  return the claimed pairs and the planner skips a claimed `(event, kind)`.
- **Logged as `stake_accepted` / `stake_declined`**, subject the Hell Nah,
  `changes.backer` the backer's id, `changes.wager.to` the stake.
- `canRespondToStake`, `stakeRequestsFor`, `openBackerStakes` and
  `STAKE_RESPONSE_WINDOW_MS` are the mirror;
  `supabase/tests/database/take_stake_responses.test.sql` is what makes it
  true. **Apply the migration before the bundle**: the board's select embeds
  `take_stake_responses`.

**A Hell Nah is confirmed before it is written.** It is the only control in the
app that commits the viewer to paying somebody, and now the only one with a
deadline on changing their mind, so `HellNahDialog` restates the price and the
deadline over the take's own wording at the moment of the click — a sentence on
a card is read when the card is new, and the button is pressed weeks later.
Every call site routes through `requestFade` in
`takes/useTakeActions.js`, which `TakesManager` and the home page's takes
card both call, each mounting `TakeActionDialogs` once: a dialog per
component would be a second answer to "has this member opted out", and the
board renders a dozen cards beside the one sheet. A component that owns its
own dialog is still the bug. The checkbox
(`confirmPreference.js`) is a **preference, not a rule** — it suppresses the
explanation and nothing else, which is why it may live in `localStorage`, and
why it is keyed per user within a browser.

**The Takes tab carries a count of what the viewer has not read.** It is the
one tab whose contents arrive without the viewer doing anything, and nothing
else on the site says a take has been posted. A count rather than Pick'ems'
dot, deliberately: the dot means "you owe something" and is answered by acting,
this means "there is something to read" and is answered by looking.
`src/components/takes/seen.js` is the pure rule (your own takes never count; an
edit does not make a take new again; an unknown mark means the whole board is
unread), and `badgeCount` on a nav item is the render. The shell borrows the
tab's own query key, so a member who sees the badge has already fetched what
the tab will draw.

**The mark is a `take_views` row, one per member** — it follows the person, not
the browser (`20260917130000_take_views.sql`). It shipped in `localStorage` for
about a day, which meant reading the board on a phone left the laptop's badge
up and clearing site data started the count from the whole board again.

- **One row per member, not one per member per season.** The tab renders only
  the active season, so one board is ever on screen, and the mark is an
  absolute instant: every take in a past season was posted before it by
  construction. A season picker on the tab is what would earn the column.
- **The mark never moves backwards, and `mark_takes_seen()` is why.** It writes
  `greatest(stored, incoming)`, because two devices are what this row exists to
  serve and they do not take turns — a laptop left open on a stale board would
  otherwise un-see what the phone just read. An RPC rather than an upsert
  purely because PostgREST cannot say `greatest` in a DO UPDATE. It is
  **SECURITY INVOKER**, unlike the submit RPCs: it touches only the caller's
  own row, so `take_views`' policies already are the rule and making it DEFINER
  would mean restating the approval guard somewhere it could disagree.
- **Nobody reads anybody else's, including the admin.** `takes` and
  `take_participants` are public reads; who has *looked* at them is not, and
  there is deliberately no admin policy on this table.
- **The mark is the newest take's own timestamp, never `Date.now()`.** A clock
  ahead of the database's would mark takes seen before they were written.
- **`useTakesSeen` holds both halves**, keyed `['takes', 'seen', userId]` —
  outside the `['takes', seasonId, …]` prefix on purpose, so a Hell Nah does
  not invalidate it. The shell reads it, the tab writes it, and one cache entry
  is what lets those two trees agree with nothing passed between them. The
  write puts the RPC's return value straight into the cache rather than
  invalidating, since the stored mark is already in hand.
- **The tab waits for the stored mark before writing one.** Firing on the board
  alone posts a write on every cold load, because "would this move forward" is
  unanswerable until the current mark has arrived. Harmless — `greatest()`
  catches it — but a request whose answer is already known.

**Sort order is app-side on purpose.** `milestoneSortKey` is a pure function
over a league-sized board, so a future `nfl_game` take can sort by kickoff
without a generated column to migrate — which is also why
`takes_target_type_check` is named and DO-guarded.

**A take can resolve on a date, or at a milestone in the author's own words**
(`20261129120000_takes_custom_milestones.sql`). Besides a week and the season's
two ends, `target_type` takes `date` (`target_date`, a calendar day) and
`custom` (`target_label`, "Before the next NFL season", trimmed, 1-80
characters). Each milestone column is set exactly when its type is chosen,
three biconditional checks, so a patch moves all four columns together
(`milestoneFromForm` builds them, `milestoneColumns` in `services/db/takes.js`
sends them).

- **`MilestoneField` is the one control**, in the composer and the admin's
  editor: the `Select`, led by "Pick a date…" and "Something else…", which open
  a date picker or a text box under it. Its state is `{ choice, date, label }`
  (`milestoneFormFromTake`).
- **A date sorts by the week it falls in**, half a week ahead of that week's
  takes (`weekOfDate`, the season's own rollover); after the season it sorts
  past "End of season" by date. Words carry no date, so they sort last. Two takes
  with the same words, in any case, share a section.
- **A `date` column is a day, not an instant**: `formatTargetDate` reads it in
  UTC so no viewer's zone moves it. A new take refuses a day already gone (the
  picker's `min` and `notBefore`); the admin's editor does not.
- **The milestone stays the author's to set once**: `takes_guard_author_update`
  and the log's member-edit predicate both list the two new columns, and
  `changes.milestone` carries `date`/`fromDate` and `label`/`fromLabel`.
  `supabase/tests/database/take_custom_milestones.test.sql` holds it.
- **Apply the migration before the bundle**: posting a custom take writes the
  new columns.

**Takes are members-only, and that is enforced in both halves.** The board
shipped public-read and was closed in `20260831140000_takes_members_only.sql`;
`Members read takes` / `Members read take_participants` are
`FOR SELECT TO authenticated USING (is_approved_member())` since
`20260903120000_member_approvals.sql`, so a signed-out *or unapproved* caller
reads zero rows straight from PostgREST. The shell half is
`customAccess: isApproved` on the takes tab — note `requiresAuth` is *not* the flag for that: despite the name it means
admin-only (`requiresAuth && !isAdmin`). The nav gate alone would have been
decoration, since the anon key ships in the client bundle.

**The route guard waits on `isAuthLoading`.** `isAuthenticated` reads false
while a stored session is still being read back, which is indistinguishable
from signed out — gating on the flag alone bounces a member's bookmarked
`/takes` on every cold load. `ViewerContext` exposes it for the same reason it
exposes `isParlayCommissionerLoading`.

**Every act on a take is logged by the database.** `take_events` is
append-only and written *only* by `log_take_event()` (INSERT/UPDATE on `takes`)
and `log_take_participant_event()` (INSERT/DELETE on `take_participants`).
There is no INSERT/UPDATE/DELETE policy on the table and the `anon` /
`authenticated` grants stop at SELECT — the triggers are SECURITY DEFINER owned
by `postgres`, so they write and nobody else does. That is what makes the log
the database's account rather than the client's: a hand-rolled POST straight to
`/rest/v1/takes` is logged exactly like an edit made in the app, and no caller
can forget to log or choose what to log.

- **One act, one row.** A statement that rewords *and* grades a take emits both
  an `edited` and a `graded`. Within `edited`, every field that moved arrives in
  one `changes` object, because one save is one act.
- **`changes` records `from` as well as `to`.** Old values exist only inside the
  trigger. "Edited" is not information; "the stake went from $20 to $50" is the
  whole point, and it is the reason `edited_at` alone was not enough.
- **`seq` is the sort's tiebreaker, not decoration.** `now()` is transaction
  time, so two events from one statement carry identical `created_at`, and the
  ids are random uuids. Sort `(created_at DESC, seq DESC)` — `getTakeActivity`
  and `sortEventsNewestFirst` both do.
- **The `edited` / `graded` timestamps are read from the row only when they
  moved.** `set_take_edited_at()` watches the body and the wager, so a
  milestone-only change leaves `edited_at` stale; reading it blindly would date
  the new event to the previous reword.
- **Backfilled rows carry `{"backfilled": true}` and no diff.** They predate the
  log and their old values were never recorded; rendering the take's *current*
  wording as what was "posted" would be a fabrication the reader cannot detect.
  `describeTakeEvent` shows a note instead.
- The participant trigger **skips the `unfaded` row when the parent take is
  already gone** — that is the cascade from deleting a take, not a withdrawal,
  and inserting it would violate the FK and make deleting a faded take
  impossible.
- The log is fetched per take (`qk.takes.activity`), not embedded on the board:
  it appears nowhere but the open detail sheet. Its key sits under
  `['takes', seasonId, …]` so the mutations' shared `invalidate()` reaches it.

**The admin edits every facet of a take in its sheet, and the log signs it
"Admin".** `AdminTakeEditor` (author, wording, stake, milestone, status) and
the roster's remove / add-for controls write through the policies that
already existed — `takes admin write` and `take_participants admin write` — so
there is no RPC and no second write path. What is new is
`take_events.acted_as_admin` (`20260915190000_take_events_admin_actor.sql`),
stamped by the two log triggers and never by the client:

- **The rule is "used the admin's privilege", not "is the admin".** Graded and
  reopened are always admin acts. An edit is one unless it is the author's own
  reword of body/wager inside 72 hours, ungraded, touching nothing else. A
  Hell Nah is one when it is moved for somebody else, or is one a member could
  not have placed or withdrawn. So the admin posting, rewording or fading as a
  member still reads under their own name. The trigger restates the member
  policies over OLD/NEW; changing a policy means changing it there too.
- **`is_admin()`, not `can_write_league()`**, against the usual rule, because
  this is attribution rather than a guard: a service-role pass has no person
  behind it and must not read "Admin".
- **`changes.author`** records a reassignment with both user ids;
  `getTakeActivity` resolves those names with the actors'.
- **`buildAdminTakePatch` sends only the fields that moved.** Resending an
  unchanged grade comes with a fresh `resolved_at`/`resolved_by`, re-dating
  and re-attributing it. `adminUpdateTake` is one UPDATE, so one save is one
  `edited` event (plus `graded`/`reopened` if the status moved).
- `supabase/tests/database/take_events_admin.test.sql` asserts both halves.

**Times are `hour: 'numeric'`, never `'2-digit'`.** The latter renders 8:42 PM
as "08:42 PM", which is not a clock face anybody writes. `formatDateTime` in
`src/lib/utils.js` is the single definition; minutes stay 2-digit.

**The `take_participants` write policies subquery `takes`,** and an RLS
subquery runs as the calling user — so restricting who may SELECT `takes` can
silently break the +1. It does not here (both are `authenticated`), and there
is a probe asserting it, but a future narrowing of the read policy has to
re-check it.

### New accounts are approved, and the approval is a row

Anyone can sign up, and masking is a client-side string compare, so before
2026-09-03 a fresh account unmasked the whole league by typing an owner's name.
`member_approvals` + `public.is_approved_member()` are the rule now
(`20260903120000_member_approvals.sql`): a confirmed sign-up is *pending* until
the admin approves it in **Settings → Approvals**, and until then the account
is a visitor with a login — names masked, members-only tabs hidden, every
member write refused by the database. Every account that existed when the
migration ran was **grandfathered as approved** by a backfill that sits before
any policy in the file, so no existing member ever saw a refusal.

- **The trigger on `auth.users` is the first and only one, and it must never
  raise.** `on_auth_user_confirmed` fires on insert or update of
  `email_confirmed_at` (when set) and inserts the pending row with
  `ON CONFLICT DO NOTHING` inside an `EXCEPTION WHEN OTHERS` block. GoTrue runs
  sign-up and confirmation in its own transaction; an exception from a trigger
  is "Database error saving new user" for *everyone*. The recovery path if it
  ever misses a row: `list_member_approvals()` LEFT JOINs from `auth.users`, so
  the account still shows as pending, and `set_member_approval()` upserts.
- **`is_approved_member()` folds the admin in** (like `isParlayCommissioner`
  on the client) **and is executable by `anon` on purpose.** The baseline write
  policies on `playoff_picks`, `award_votes` and `pick_em_submissions` have no
  `TO` clause, so they are evaluated under `anon` too, and a policy calling a
  function the role cannot execute *errors* instead of denying.
- **What it gates:** `Members read takes/take_participants/take_events`; every
  author write on `takes` and `take_participants`; the six baseline own-row
  write policies on `playoff_picks`, `award_votes`, `pick_em_submissions`; and
  the three SECURITY DEFINER submit RPCs (`submit_pick_em_picks`,
  `submit_td_parlay_pick`, `submit_playoff_picks`), which carry the guard
  themselves because RLS does not apply inside them. Public reads are
  untouched. Adding a member write path means adding the guard.
- **Writes go through RPCs, not RLS on the table.** `set_member_approval(id,
  status)` stamps `decided_at`/`decided_by` server-side and upserts;
  `delete_member_account(id)` is *Revoke*: a hard delete of the `auth.users`
  row, refusing the admin's own id. Cascades: `auth.*`, `takes`,
  `take_participants`, `td_parlay_picks`, `award_votes`, `league_roles`,
  `member_approvals`; `take_events` keeps NULL-actor rows; `pick_em_submissions`
  and `playoff_picks` have no FK and keep their rows as history. *Reject* is a
  pending row hidden from the queue and reconsiderable; the person is never
  told which they are — the client only reads the boolean.
- **The client lever is `teamOwnerNames`.** `ViewerContext` hands a signed-in,
  unapproved viewer an empty owner list, and every `getMasked*` helper and
  `canViewFullData` already masks on an empty list — so no call site changed
  and none can forget. `isApproved` (admin folded in) replaces
  `isAuthenticated` for the Takes tab, the awards vote gate, the pick'ems nag
  dot, and the `isAuthenticated` prop the shell passes to the four tab
  components, which always meant "may submit". Copy is three-way: signed-out
  "Sign in…", signed-in-unapproved "awaiting approval", approved.
- **The route guard waits on `isApprovalLoading`** for the reason it waits on
  `isAuthLoading`: a false `isApproved` during the fetch bounces a member's
  bookmarked `/takes`. The flag is never true signed-out or for the admin,
  whose query is disabled and would pend forever.
- **Pick'ems, Playoffs and Awards are members-only tabs, and so is the
  newsletter link** (since 2026-09-15). `customAccess: isApproved` on the first
  two; `isApproved && awardsAccessible` on Awards, so the release rules still
  apply to members; and `isApproved` around `NewsletterLink` (a row in the
  phone tab bar's Menu below `lg`). Signed-out and
  unapproved viewers see none of them, and a deep link redirects to the default
  tab once approval has loaded (the guard above). **This is a shell gate
  only:** unlike Takes, the tables behind these tabs are still public-read at
  the database. `e2e/smoke.spec.js` asserts the signed-out half.
- **Approval is not pushed to the member's browser.** The admin's
  `invalidateQueries` reaches the admin's cache only; `useIsApprovedMember`
  polls once a minute while the answer is no and refetches on focus, and the
  notice has "Check again". The database refuses writes regardless.
- **Every test that renders the real `ViewerProvider` stubs
  `getDb().users.isApprovedMember`** beside `isParlayCommissioner` — that is
  why the functions live in `services/db/users.js` and not a module of their
  own. Omit it and the suite fails as masked names.
- **Probes** (role-impersonating `execute_sql`, `begin … set local role …
  set_config('request.jwt.claims', …) … rollback`), verified 2026-09-03: anon
  and an unapproved authenticated caller read zero takes and are refused by
  all three submit RPCs *before* the week lookup ("has not been approved");
  an admin (a `league_admins` row) is approved with no row; the listing is empty for a
  non-admin; both write RPCs raise 42501 for a non-admin; the delete refuses
  the admin's own id. Note that temp tables created before `set local role`
  need a `GRANT` to `authenticated` or the probe fails on its own scaffolding.

### Home is the front door

`/` resolves to `/home` (`DEFAULT_TAB = 'home'` in `FantasyFootballApp`),
and so does an unknown or forbidden tab — a page that explains itself to
whoever arrives, where the rankings table did not. The plan it follows, in
four PRs, is JITS-45: the page; pick'ems; records, takes and recent form;
then the design pass.

- **Two shapes, chosen by the nav's own flags.** A signed-out viewer or an
  account awaiting approval gets `HomeDirectory`: a card per tab
  `shouldShowTab` allows, built from the shell's `navTabs` — never a
  hand-written list, so a tab's access rule and its card cannot disagree.
  An approved member gets the dashboard. `HomePage` waits on `isAuthLoading`
  and `isApprovalLoading` before choosing, for the reason the route guard
  does.
- **Present tense only.** Home reads `useActualWeek()`, never the viewed
  week, and passes `actualWeek: null` until the season config has a start
  date. The tab carries `weekAware: 'desktop'`: the shell renders
  `InlineWeekNavigator` from `lg` and hides it below (`false` would hide it at
  every width) — a flag on the definition, not an `activeTab === 'home'`
  literal. On desktop the control is the way into a week on the other tabs and
  changes nothing on this page. Profile keeps it at every width, and it changes
  nothing there either. Links into a
  week-aware tab call `ctx.openTab()`, which resets the viewed week to the
  actual week first.
- **Widgets are registered, not placed.** `src/components/home/homeWidgets.js`
  is the ordered list (`id`, `title`, `column`, `Component`, `when(ctx)`);
  `HomePage` maps it into the grid. Below `lg` the columns are
  `display: contents` and the list order is the reading order. A widget
  receives `{ ctx }` only and calls its own hooks against keys the tabs
  already use, so opening a tab from Home is a cache hit.
- **Every widget renders inside `HomeWidget`**, which owns the card, the
  header and chevron, the skeleton, the empty state and the query-error card
  with Retry. `HomePage` also wraps each one in an `ErrorBoundary` with a
  `fallback`, so a render crash takes one card, never the page.
- **One pure function behind each widget, and the tests live there:**
  `utils/viewerTeam.js` (whose team — owner name through
  `normalizeOwnerName`, never `teams.user_id`), `utils/home/matchup.js`
  (season phase, the week's game, a bye, the series sentence),
  `utils/home/streak.js` (a standings row's streak, from the games when the
  RPC's is blank).
- **A team name opens its profile**, through `TeamLink` (see "The profile is
  the franchise's page"), so the hero, the standings and the rankings slice
  link there for a member and keep their old destination for anyone else.
- **The hero shares the Schedule tab's lineup.** `LineupPanel` was lifted
  out of `ScheduleManager` into `schedule/LineupPanel.jsx`; both import it.
- **The brand is a link to `/home`** — the only way back from Settings and
  Alerts, which have no tab.
- **The rankings and standings are tables wider than their cards, on
  purpose** (`ui/scroll-table.jsx`). The columns a reader wants first fill
  the card by default; the rest are a swipe or a scrollbar to the right.
  Only the rank is `sticky` (the team scrolls with its figures), and so is
  the header. The default view is
  exact at any card width because the viewport is an `@container` and the
  team column is `max(<twelve letters>, 100cqw - <the other default
  columns>)`. The table's width is that plus every other column; the sums are
  spelt out beside each table, and **changing a column's width means changing
  the sum**. A name never loses its first twelve letters, so in a narrow card
  the last default column moves off to the right instead.
  - Sticky cells inherit the row's background, so row tints are **opaque**:
    `color-mix(...)` over `--card` (`ui/table-tones.js`), never `bg-x/15`.
    A translucent tint lets the scrolled columns show through a sticky
    cell. The viewer's rail is an inset shadow on the first cell, as
    `ff-viewer-row` draws it.
  - The rankings show every team about five rows tall, and scroll
    themselves on load so the viewer's row is centred: once per mount, in a
    layout effect. "Playoff%" is the odds column's name.
  - The scroller's chevron sits above the sticky header (`z-10`); without it
    the header cells paint over it.
  - Not `ui/scroll-hint.jsx`, which captions content that happens to
    overflow. Here every table overflows by design, and a caption under each
    would be noise.

**Pick'ems and the parlay can be made and submitted from Home**
(`widgets/PickemsParlayWidget.jsx`), through the tab's own pieces, so the two
surfaces cannot drift:

- **Two tiles and one panel.** Each tile answers one question ("are my picks
  in?", "who is my scorer?") with one headline and one line under it, and
  carries the league's answer to the same question as a meter at its foot.
  Tapping a tile opens the single panel under both: the matchups with the
  submit bar, or the player picker (`ParlayMyPick` with `initialEditing`,
  which folds the panel on save through `onDone`). Never a box for every
  fact. A tile is a `<button>`, so nothing inside it may be a `div`, and
  that includes `Skeleton`.

- **One form state, `pickems/usePickEmForm.js`.** The selection, the edit
  state, submit and cancel, for `PickEmsSubmission` and the widget alike. A
  refusal from `submit_pick_em_picks` comes back as `error`; it used to be an
  unhandled rejection the page never showed. The picks count only the games
  still to pick, so a pick on a finished game no longer keeps the form from
  ever reading complete.
- **Unsubmitted choices are a draft** (`pickems/pickDraft.js`):
  `localStorage`, `pickems:draft:<userId>:<pickEmWeekId>`, a convenience like
  `confirmPreference.js` and never a rule. Precedence when a form mounts is
  the draft, then what was submitted, then nothing — per game
  (`initialSelections`). A draft that changes a submitted pick reopens the
  form for editing. Submitting clears the draft's picks, and so does
  cancelling an edit. A write sweeps the member's other weeks. Every storage
  call is wrapped. Tests that render a form clear `localStorage` in
  `beforeEach`, or one test's typing becomes the next one's form.
- **Shared components, not copies:** `MatchupPickCard` (with `compact`),
  `PlayerPicker` (`idPrefix`, `onChange`), `ParlayCurrentPick`,
  `ParlayMyPick`, `PickEmsSubmitBar` (a `className` to re-fit it in a card).
- **`PickEmsManager` reads through the `usePickEms` hooks** — it used to load
  with raw `getDb()` calls into `useState`, so a submission anywhere else was
  invisible to it, and its own submissions never cleared the nav's "you owe
  picks" dot, which reads the shared `userPicks` entry.
- **"9 of 14 picked · 7 of 14 parlays in"**: the denominator is the
  season's `league_size`, which the admin sets on each season card in
  **Settings → Seasons** (`seasons.setLeagueSize`, through
  `useLeagueMutations().setLeagueSize`). Since 2026-10-26; before that it was
  `count_approved_members()`, which counted every approved account — test and
  spare logins included — and read "of 15" in a fourteen-team league. That
  function and its pgTAP test are still in the database, unused by the app.
  Without a league size the line reads "9 picked", never "of —".
  `utils/home/pickems.js` is the arithmetic.

**Records, takes and the last three weeks** complete the dashboard:

- **The records carousel** (`widgets/RecordsCarousel.jsx`) is
  `utils/home/records.js` over the record book. *New this week* compares two
  books by row identity (`rowIdentity`: a streak keyed on where it began):
  the book now, and the book built from the same source without the latest
  scored week (`withoutWeek`). Records built on season transaction counts are
  left out of that slot, because a count cannot be rolled back a week. A top
  five is a place, not five rows (see "A row new to a top five is highlighted").
  *Record of the day* is a #1 picked by an FNV hash of the local date over
  the sorted #1s, the same for everyone and stored nowhere. *Yours* is the
  viewer's best top-five place. `useHomeRecordBooks` is the record book's
  own query key with its own `select` (`buildHomeRecordBooks`), so Records,
  Compare stats and Home share one fetch. It waits on `useNearViewport`.
  Rows are named through `records/describeRow.js` and
  `records/recordIdentity.js`, both lifted out of the Records tab, so a row
  reads the same in both places.
- **`/history?tab=records&record=<id>`** (`records/recordLink.js`) opens the
  Records tab on that record's scope, rings the card, expands it and scrolls
  it into view once. A card links only when `ctx.canOpenTab('history')`:
  History is the admin's and the team owners'.
- **The takes card** (`widgets/TakesWidget.jsx`) always shows
  `takes/homeTakes.js::selectHomeTakes`: the two newest, plus every take
  graded in the last 72 hours, graded first. Below them is the card's spare
  room: on a desktop it is the last card in the narrow column and stretches to
  wherever the wide one ends, and it fills that with the rest of the board,
  newest first (`moreHomeTakes`), as many as fit whole. `useFitCount`
  (`src/hooks/use-fit-count.js`) finds that by adding one and taking it back
  if it spills, in layout effects, so nothing half-fits on screen. The extra
  list is absolute inside a `flex-1` filler, so it can never make the card,
  or the column, taller. Unstretched (a phone, a tablet) the filler has no
  height and the card shows the essentials only. `e2e/home-takes.spec.js`
  holds both widths. It renders the board's own
  `TakeCard` with `compact` (one component, two densities). It **never writes
  the seen mark**: two cards are not the board, and marking them read would
  clear a badge for takes the member has not seen.
- **Last 3 weeks** (`widgets/RecentForm.jsx`) is
  `utils/home/recentForm.js` over a *light* `buildSeasonIndex` (season,
  teams, games, rank snapshots) through the franchise profile's `seasonArc`,
  never the heavy `useSeasonWeeks` source. Its chart is a lazy chunk
  (`RecentFormChart.jsx`), so recharts stays out of the landing bundle.
  Hidden until the viewer's team has a scored game.

**How it looks, and the rules that keep it that way:**

- **The matchup is one scoreboard band.** From `md`, each side is one row,
  identity at the outer edge and score toward the middle, so the card has no
  dead centre. On a phone the identity sits over the score. Behind it is
  `FieldBackdrop`: each side washed in its franchise colour
  (`color-mix` over `getTeamColor(team).value`, inline, never a runtime
  class name), with faint yard lines and a midfield. That is the page's one
  decorative element. `ShareBar` is each side's share of the combined
  points, a tug of war and not a probability. Everything else the
  scoreline has to say is one line from `utils/home/matchup.js::matchupStatus`
  ("Projected · You trail by 12.6"; a final reads to the hundredth).
- **Head to head is two columns from `lg`:** the series (the record set
  large, the split by phase, the streak, two notable games) and the last
  meetings, one per row with the **year leading**, since that is what a
  reader scans. "Full head-to-head" is
  `history/headtohead/headToHeadLink.js::headToHeadPath`:
  `/history?tab=headtohead&franchise1=<id>&franchise2=<id>`. These are
  **franchise ids, never names**: an opaque uuid in a shared URL says nothing
  about who is in the league. `LeagueHistoryManager` opens the pairing only
  when both ids are franchises it knows.
- **The desktop columns end level.** Which column a widget sits in was
  chosen by measuring: Standings in the wide column, with its divisions side
  by side, then Last 3 weeks; Records in the narrow one, as a one-card
  carousel. Even so, card
  heights move with the data, so the column wrappers stretch
  (`lg:self-stretch`) and the last card in each grows to the column's end.
  Never `items-stretch` on the outer grid: below `lg` the columns are
  `display: contents` and every card is a grid item, which would stretch
  cards across rows on a tablet.
- **Cards size by their own width, not the viewport** (`@container`, `@md`,
  `@xl`, `@3xl`) wherever one widget can be a whole phone, half a tablet or
  a third of a desktop: the rankings slice, the record carousel, the
  standings.
- **Motion reveals, once.** Cards rise 8px and fade in, staggered 40ms
  (`.home-reveal` in `globals.css`, `--reveal-delay` set inline by
  `HomePage`). The animation uses `translate` with `backwards` fill, so no
  property is left on the card afterwards: a lingering transform would make
  every card the containing block for a `position: fixed` child. Scores and
  record figures count up over 600ms on first arrival (`useCountUp`,
  `src/hooks/use-count-up.js`), then follow refetches without animating.
  Both honour `prefers-reduced-motion`. Nothing loops except the parlay's
  existing live dot.

### Punishment Watch is the odds model, asked who finishes last

From the Tuesday week 9 is scored (`PUNISHMENT_WATCH_AFTER_WEEK`, read by
`showsPunishmentWatch`) the home page has **Punishment Watch**
(`home/widgets/PunishmentWatch.jsx`), under the bracket: the bottom four
(`WATCHED_TEAMS`), each with the chance of finishing last, and one team's detail
open at a time (the viewer's if they are in the four, else last place).
`services/punishmentWatch.js` is the model and `utils/home/punishmentWatch.js`
the sentences; both are pure and tested.

- **Punishment is last place in the regular season by the canonical sort**, the
  rule in "How seasons were decided". The model plays out the rest of the season
  with `simulatePath`'s draws in `simulatePath`'s order, so it is the same model
  as Playoff%, and takes the bottom of `standingsOrder` in each season.
- **100 and 0 are arithmetic, never a frequency.** Locked is `lockedEnds`; safe
  is `isSafe`, a rival who cannot catch the team even if it loses out. Anything
  still open is held to 1-99. `winsToBeSafe` is the same bound, so it can ask
  for a win more than strictly needed, never one fewer.
- **The most likely way down is a record, then a run.** The record over the games
  left that ends in punishment most often, how often it does, and the likeliest
  order of results to it. One exact run is nearly always "lose out", because
  every 1-4 run is a fifth of the 1-4s, so picking the run first said nothing.
- **The games that matter** are every game left by how far it moves this team's
  chance, its own and other people's, and whom to root for in the latter.
  **The real race** is who finishes just above it in the seasons it is last.
- **History is the record book's**: `buildSituations` now returns `places`
  (`placeOutcomes`: for the 1st-4th from the bottom after N games, how many
  completed seasons and how many punished) beside `starts`. Read on the record
  book's own query key through `useSituations`, after `useNearViewport`.
- `e2e/punishment-watch.spec.js` holds it at both widths, on the e2e league with
  a season scored through week 9 (`openLeague`'s `tables` override).

### Settings is a tab, reached by the cog (or the Menu)

`/settings` is a tab in `FantasyFootballApp`'s `mainTabs` like every other —
same route table, same route guard, rendered inside the shell's `main` with
the header, week control and phone tab bar still in place. What makes it
different is `inNav: false`: it appears in neither the header list nor the
phone tab bar. From `lg` its entry point is `SettingsLink`
(`src/components/navigation/ResponsiveNavigation.jsx`), the cog the shell
renders beside `LoginDropdown` for a signed-in viewer; below `lg` it is the
Settings row in the tab bar's Menu (see "The phone tab bar is five slots").
Access is `customAccess: isAuthenticated` — approved or not, Profile is
theirs.

Before 2026-09-10 it was a static `/settings` route in `App.jsx` to a page
mounted *outside* the shell, with its own header row and a Back button that
called `navigate(-1)`, reachable only through an item in the avatar's
dropdown. Getting there was two clicks and getting out was the browser's
history; the nav and week control vanished while you were on it. Do not put
it back in the dropdown, and do not give it a header of its own —
`UserSettingsPage` uses `PageHeader` like every tab. `App.jsx` still skips
`DisplayNamePrompt` on that path, because the page already offers the field.

### Statistics is one tab with the rankings

Since 2026-10-23 there is no `statistics` tab. The rankings tab (id
`rankings`, so every link and bookmark still lands) is labelled **Statistics**
in both navs and has three faces, in `?view=` (`power-rankings/rankingsViews.js`):
the power rankings table (the default, no param), `analysis` and
`statistics` (`StatisticsPanel` with `embedded`, which drops its own
`PageHeader`). `RankingsHeader` titles all three and draws Analysis and
Statistics as toggles beside each other: pressing the lit one goes back to the
table. The view is in the URL so the phone's back button walks through it, and
`/statistics` is a static redirect in `App.jsx` to
`/rankings?view=statistics`.

### The bracket is projected until it is drawn

From the first week of 2026 the playoff page fills its bracket from the
standings, and the home page shows the upper bracket once week 10 is scored.
Both, and the Path to the Playoffs scenario, go through
`utils/projectedBracket.js`. It used to be a rule here that a bracket showed TBD
until real rows existed; the league asked for the projection instead.

- **`resolveUpperBracket` is the one answer to who is in a slot.** Real rows win
  slot by slot (`organizeSeededBracket`), so the same call covers a projection,
  a half-drawn postseason and a finished one. `BracketView` draws it. Seeds are
  the RPC's `playoffSeed`, so the bracket cannot disagree with the standings;
  `seedOrder` numbers everyone else on from 7 for the consolation pairs (7v8,
  9v10, 11v12, 13v14, which is how 2025 drew them).
- **A projection is read-only.** `PlayoffsBracket` disables every slot while
  `isProjected`: a pick is stored against a real game, and a pick on a team that
  later slips out of the field would point at one that never happens. Say
  "Projected" wherever it renders.
- **The semifinals are not guessed.** They re-seed, so seed 1's opponent is
  "Lowest seed left" until both round-1 games are played.
- **`HOME_BRACKET_AFTER_WEEK` (10) is the home card's gate**, read by
  `showsHomeBracket`: every game of that week scored, or any postseason row. A
  part-scored week does not count. Pre-2026 seasons project nothing.

**The bracket challenge opens and closes itself**
(`20261217120000_playoff_bracket_window.sql`). `public.playoff_bracket_state(season_id)`
is the one rule, and `submit_playoff_picks`, both `playoff_picks` write policies and
`getPlayoffBracketStatus` all read it:

- **Opens** once every `regular` game of week `regular_season_weeks` (14) has a
  result. Derived on read: no cron, no stored "opened" flag.
- **Closes** at 8:15 PM, `seasons.timezone`, on the Thursday of the first postseason
  week (`playoff_bracket_deadline`: `start_date + 7 * regular_season_weeks + 2`). Not
  the pick'ems kickoff rule; the league named a time.
- **`playoff_config.submissions_override`** is `open`, `closed` or null (automatic),
  set from Playoffs → Admin → Submissions. A forced open ignores the deadline, so set
  it back to Automatic afterwards.
- **`submission_deadline` is an explicit deadline when set**, nullable with no default.
  It used to default to 2025's deadline, so any row created by another write (Release
  results upserts one) was closed on arrival: 2026's was, on its deadline day.
- **No config row is automatic**, not closed (the page) or open forever (the old RPC).
- The policies have no `TO` clause, so the three functions are executable by `anon`.
- `submit_playoff_picks`'s ON CONFLICT is `(season_id, user_id, matchup_id)`. It was
  `(user_id, matchup_id)`, which matched no index, and every submission raised 42P10
  until 2026-12-17. `supabase/tests/database/playoff_bracket_window.test.sql` submits
  twice for that reason.

**The Schedule tab draws the postseason as the bracket**
(`schedule/PlayoffSchedule.jsx`), for a postseason week in the week view and in
place of the playoff weeks in the full season. It has no opinion of its own
about who is in a slot: it is `resolveUpperBracket` through `BracketView`, the
component the home card and Path to the Playoffs draw, and it takes any season's
bracket, which is what the History season bracket can build on.

- **A matchup opens a box score.** `BracketView` takes `onOpenMatchup`, and
  without it stays a picture, so the home card did not change. A matchup is a
  `<button>`, which is why `BracketSide` is spans. The box score is the tab's own
  `GameCard` with `boxScore`, in a bottom sheet at every width: a score the admin
  edits and a lineup a member reads are the same ones as on a regular week, and
  opened in place it would land a screen below the tap once the rounds stack.
- **A slot with no game still opens.** `boxScoreGame` stands in for the row, with
  `isProjected`, so the card offers no score to edit. `LineupPanel` then reads
  the live branch of `useLineupsForWeek`: each roster today, against that week's
  NFL games. A slot with nobody in it stays a card.
- **Nothing that was on the schedule has gone.** `consolation` on the resolved
  bracket is every postseason game the rounds do not draw, placement games
  included, and they sit under it with the same card. Nothing projects those.
- **`fallback` is the old list**, for a league with no full field. Pre-2026
  seasons never reach this component.

### The standings drawer reads three ways

The drawer's toggle is **Live · Official · Week** (`StandingsViewToggle`), for the
active season. A past season has one table.

- **Official is the RPC.** It reads the totals the triggers roll onto `teams`, so it
  can only ever say "as of now", which is why the other two need a mirror.
- **Live plays the week in progress as if the games ended now,** and shows each row's
  movement against Official. It is the default while a game is on. It is computed by
  `standingsForView` (`utils/standings/standingsView.js`) and read in two places, the
  drawer and the home page's standings card; the rankings stay official. A
  game still at 0-0 has not started, and counting it would hand both teams a tie.
- **Week N is the table as it stood.** The picker offers weeks with every game scored.
- **The home standings card has Live · Official and no Week** (since 2026-11-02),
  through the same `StandingsViewToggle` with no weeks, and `RankMovement` under the
  rank. A home card is about now, so a past week is the drawer's. With no week in
  progress the card draws no toggle: one choice is no choice, the toggle's own rule.

**`utils/standings/computeStandings.js` is the RPC's client mirror:** teams and games
in, the RPC's row shape out, through `compareStandings` and `computeSeeds`.
`standingsThrough` calls the same `tallyRecords`. `computeStandings.test.js` holds it
to the RPC's real output for 2025 and 2026 (ids anonymised in sorted order, so the id
tiebreak still means what it did). Changing the rule means changing the RPC,
`utils/playoffSeeding.js` and that fixture together.

Compared on 2026-11-02 for all of 2020-26, every record, rank, playoff spot, seed and
bye matched for every team. Two things did not, and neither is the mirror's:

- **`teams.current_streak` is blank on every row,** so the RPC always reports none. The
  mirror works it out from the games, as `streakOf` already did.
- **Three 2025 teams' stored point totals differ from their own games** by 2-6 points,
  while their records agree. That is drift in `teams`. The test pins them by anonymised
  id rather than loosening the check for everybody.

**The bracket under the tables is drawn from whichever rows are showing,** through
`resolveUpperBracket`, so real rows winning slot by slot needs no rule of its own. A
week's view stops at that week, so it shows the bracket that week projected. Under Live
a drawn game shows its live score, and `isCompleted` staying false is what stops it
calling a winner. Seeded seasons only.

The rank column's arrow sits under the number. The table is `table-fixed` and already
tight, and a wider rank column pushes Owner into Record.

**A settled team reads "– clinched" or "– eliminated"**, in the drawer and the home
card, from the week it is settled until the last regular-season game is scored. Then
every mark goes, and the row tints say who is in. `withPlayoffStatus`
(`utils/standings/standingsView.js`) puts `playoffStatus` on each row, using
`playoffStatus` in `services/playoffOddsCalculator.js`: `mathematicalStatus` over the
view's own results, with every unscored regular-season game still to play. So it says
exactly what Playoff% says at 100 and 0, and a test holds the two together. Live
counts the live scores, and Week N keeps the weeks after N to play. The tag
(`PlayoffStatusTag`) follows the name on the wide table. It goes under the name in the
phone rows and the home card, where it would otherwise truncate the name to a letter.
Playoff% says "Clinched" and "Out" at 100 and 0 at every width, through `OddsCell`.

### Path to the Playoffs is the odds model, asked "what if"

`/playoffs?tab=path` (`src/components/playoffs/path/`) lets a member pick any
team, decide any game left, and see the odds, bye chance, seed chances, the
record it takes, the first-round opponent, the games that matter most, the league
and the bracket under that scenario. `services/playoffPathCalculator.js` is the
model and `PathToPlayoffs.jsx` renders it.

- **It is the same simulation, not a second one.** `simulatePath` draws from
  `createSimulationNormal` in the same order as `simulateMadeField`, with
  `fieldSeeds` agreeing with `computeSeeds`, so with nothing decided it reads
  exactly the Rankings tab's Playoff%. A test holds that. Change the model in
  `playoffOddsCalculator.js`, or the two will drift.
- **A decided game is still played.** Its scores are drawn and swapped if the
  wrong side led, so its points still reach the tiebreak and every other draw
  stays where it was. One press moves the odds by that game alone.
- **100 and 0 stay `mathematicalStatus`'s**, over the records with the decided
  games applied, at a lower `exactLimit` because this runs on every press.
- **One pass answers everything.** Every simulated season already played every
  game, so a game's swing and a record's chance are tallies inside the loop, not
  further simulations. It runs on the main thread behind `useDeferredValue`.
- **The URL is the scenario, and the only state.** `team` and `s`
  (`encodeScenario`): `8c1` is week 8, the third game by id, team 1 wins. The
  index runs over every game of the week, so a link survives that week being
  scored; a token for a played game is dropped, because the real result won.
  Nothing is stored, so there is no save and no migration.
- **Its bracket is seeded on each team's average finish** (`scenarioStandings`),
  through the league's own rule, because one simulated season is one roll.
- **The standings table is a different reading of the scenario, on purpose.**
  `ScenarioStandings` is `computeStandings` over `applyScenario`'s games, so it
  counts real results and decided games and nothing else: exact records, the
  league's own seeds, and `withMovement` against today. The odds and the bracket
  play an undecided game out; the table leaves it out. Both captions say so.
- **A decided game with no typed points plays at its projection**
  (`projectedGameScore`: each team's expected score, the winner taking the higher),
  so points for stays comparable between teams with different numbers of decided
  games.
- **Each side of a game card carries the team's record going into that week**
  (`recordsGoingIn`): the games played plus every game decided before it, through
  `tallyRecords` over `applyScenario`'s games, so deciding week 9 moves week 10's
  records. An undecided earlier game is never guessed at; it reads "· 1 undecided"
  beside the record, the standings table's rule.
- **Typed points are in the token, as hundredths:** `8c1-13250-11020`. They decide
  the game, and in `simulatePath` that game plays at those figures in every season.
  They are written only when they agree with the side, so a preset that changes a
  winner drops them. A level score is refused, since the token has no side for it.
- **Points only split teams level on record**, so `pointsToGetIn` asks exactly
  that: in on record, in by a cushion, a number of points from a level team, or a
  result has to change first. It re-runs `computeSeeds` with the points added, so
  the answer follows the league's rule rather than restating it. `scoresNeeded` is
  the same gap game by game, over the games the team wins in the scenario. Show
  those to the hundredth: a rounded-down target falls short.
- **The summary card is the page's header and is pinned from `lg`.** Title,
  team picker, presets and Copy link sit on the card beside the odds, bye and
  average finish, so a press anywhere on the page is seen landing. Its band is
  measured into `--path-summary`, and the standings column beside the games is
  pinned under it, scrolling itself if it is taller than the room left. Below
  `lg` the card is most of a phone, so it scrolls away and a zero-height sticky
  strip (record, seed, odds, bye, finish) shows once an `IntersectionObserver`
  says the card is out of view. Below `lg` the columns are `contents` and
  `order` puts the table after Remaining schedule.
- **The way in is `PathToPlayoffsButton`,** in the standings drawer's view row and
  the home standings card, for viewers who may open the Playoffs tab.
  `showsPathToPlayoffs` hides it, and the bracket card's link, once the last
  regular-season game has a score, which is the moment the tool says the field is
  set. The next season's unplayed games bring it back; nothing has to be reset.

### The automation dashboard watches; it cannot run anything

**Settings → Automations** (`src/components/admin/AutomationsDashboard.jsx`)
is the inventory of every job that runs without a person: the three GitHub
Actions workflows, the pg_cron jobs that dispatch two of them, the database
triggers, CI and Dependabot — what each
pulls, what it writes, its last run, and what to do when it did not run.
Rules that are load-bearing:

- **Read-only by construction.** The jobs hold the service-role key and the
  ESPN cookies; the browser holds neither. The page reads `sync_runs` and
  the tables the steps own (`services/db/syncRuns.js`) and links to the
  workflow's *Run workflow* button. There is no mutation and no query key to
  invalidate; the hooks refetch on focus and once a minute.
- **Which workflow wrote a `sync_runs` row is derived from its steps.**
  Both scheduled jobs run `scripts/sync-week.js`; the daily refresh is the
  same script with five `--skip-*` flags, so `classifyRun` attributes a row
  to the daily refresh when `scores` *and* `snapshot` read `skipped: 'flag'`.
  A row with no steps yet is attributed by proximity to a cron slot. Adding
  a skip flag to `daily-refresh.yml` means updating `skips` in
  `automationCatalog.js`, or the row is filed under the weekly sync.
- **A string `skipped` is a skip; an object is not.** The parlay step
  reports `skipped` as a map of reason → count for picks it left pending,
  which is the step *running*. `summarizeStep` checks the type.
- **"Success" is not "current".** A run can report success on Tuesday and
  the week's snapshot can still be missing on Thursday. The recommendations
  read `getAutomationHealth` — newest snapshot week, newest player-stats
  week, roster and transaction timestamps, NFL calendar rows, FPI week,
  which `pick_em_weeks` exist, pending parlay grades — against the calendar
  week, and say so per table.
- **A slot is missed only in season, and only after thirty minutes' grace.**
  Out of season the script exits before opening a row by design, so "no run
  this week" is *idle*, not a failure. A cron run more than ten minutes past
  its slot is *late* (a note), and a daily refresh more than twenty is a
  warning because it lands after the 17:00 UTC kickoffs it exists to
  precede. The grace was three hours and "late" an hour while GitHub's own
  cron started runs two to five hours late; pg_cron dispatches on the
  minute, and the longest legitimate wait is the `espn-write` concurrency
  group (a 15-minute job timeout). So a late run waited on something, and a
  missed one usually means the dispatch token. `MISSED_GRACE_MS` and
  `LATE_AFTER_MINUTES` in `automationCatalog.js` are the definitions.
- **The week strip is the same schedule, projected.** `upcomingSchedule`
  lays the next seven *local* calendar days out, today first, with every
  cron slot on each in the viewer's zone, labelled with the automation's
  own `name` so the strip and the cards agree. Today's elapsed slots are
  marked from the log (ran / due / missed / idle); nothing is fetched for
  it. A new scheduled job appears there by being added to `AUTOMATIONS`
  with a `schedule.cron`, not by editing the strip.
- **The rules are pure and tested** in
  `src/components/admin/automations/automationCatalog.js` — the same
  decide/execute split as the grader and the game mapper. The component
  renders their output and nothing else.
- `sync_runs` stays public-read like every league table; the `isAdmin`
  gate on the settings tab is an affordance, and the hooks are disabled for
  anyone else so a member's browser never issues the reads.

### Seasons end explicitly
`public.finalize_season(season_id, dry_run)` derives a season's final placements
from its games and writes `teams.made_playoffs/playoff_seed/playoff_wins/
playoff_losses/playoff_finish/final_rank` plus `seasons.is_completed/
completed_at`. It is idempotent and guarded by `can_write_league()`. It used
to be followed by `compute_season_awards`, which wrote eleven stat awards; those
are records in the record book now, `finalizeSeason` no longer calls it, and
`20260915150000_retire_computed_awards.sql` deleted the rows and dropped the
function and `v_record_book` (applied 2026-09-15). Playoff W/L counts bracket
games only (`v_game_results.is_playoff`).
Rules that are load-bearing:

- **It raises rather than guessing.** An incomplete game, no championship game,
  or a bracket that is not six teams stops the run — and from 2026, a season
  without exactly two `bye` rows. A wrong champion is worse than no champion,
  and every downstream view keys off `playoff_finish`.
- **Seeding changed in 2026 and the function branches on the year.** Through
  2025 seeds 1-6 went to the bracket by overall standing and byes were not
  represented; from 2026 the two bye teams are seeds 1-2 and the other four
  bracket teams are 3-6, all by the canonical sort — win% desc, points for desc,
  points against asc. Re-running a 2025 finalise is byte-identical to what is
  stored, and there is a probe that asserts it. `utils/playoffSeeding.js` is the
  client-side mirror of the same rule, and `get_standings_by_division` its
  live-standings mirror; changing one means changing all three.
- **`teams.playoff_finish` is the fact.** `getChampionships`,
  `v_franchise_career` and the record book read the placement; no award has
  ever been the source of a champion.
- The vocabulary is `champion/2nd/3rd/4th/5th/6th/none`, matching 2020-24.
  Consolation finishers get `none` and a `final_rank` of 7..N.
- **`setActiveSeason` finalizes the season it replaces**, non-fatally, in the
  style of `carryTeamsForward` — it reports `finalizedPrevious`/`finalizeError`
  on the returned season. A season with games still to play is skipped silently;
  setting next year up early is normal.
- `createSeason` carries `timezone`, `espn_league_id` and the six `pickem_*`
  columns forward and sets `espn_season_year = year`. It never inherits
  `start_date` (a different Tuesday every year) or `awards_release_at` (an act,
  not a setting); `start_date` comes from the admin's create form.
- `scripts/sync-week.js::reasonToSkip` exits 0 for a completed season or one
  that has not started, and **throws** when `start_date` is NULL — every week
  number is derived from it, so silence there means syncing the wrong week.

### League History reads the live schema
`services/db/history.js` + `hooks/queries/useLeagueHistory.js` are the whole of
the History tab. They read the unified views — `v_team_standings`,
`v_game_results`, `v_head_to_head`, `v_franchise_career` — and, for the record
book, the tables themselves, so a season becomes history the moment
`finalize_season` runs, with no import step.

The `historical_seasons/_teams/_games`, `season_awards`, `head_to_head_records`,
`franchise_records` tables and the `mv_*` views are the **dead** pre-2026 path:
filled once in Nov 2025 by scripts deleted in the Aug 2026 refactor, so 2025
could never appear in them. `src/components/history/__tests__/historySources.test.js`
fails if anything references them again. Reading both at once is what
double-counted every 2020-24 matchup.

`transactions` is season-keyed; read it directly. `transactions_2025` is a view
over the *active* season, not over 2025 — it is what labelled 2026's numbers
"2025".

**The franchise profile's record trend** (`franchises/RecordTrendChart.jsx`)
plots games over .500 after each **regular-season** week — a bracket run would
end seasons at different weeks. Its source, `getRecordTrendSource`, is one small
league-wide read (seasons, teams, scored regular games) cached under
`qk.history.recordTrends`, so comparing any team costs nothing; the record
book's source would work too but carries lineups and transaction events.
`utils/recordTrend.js` is the pure half. Colour follows what differs: one team
colours its seasons by their place on the league calendar (2023 is one hue on
every profile); several teams wear their franchise hue, older seasons fainter.

### The profile is the franchise's page

`/profile/<franchise id>` is what every team name on the site opens: what a
franchise says about itself, what it has won, and the whole of its history.
`/profile` alone is the viewer's own. It is a tab with `inNav: false`, reached
by the names, the header avatar (`ProfileAvatarLink`, the viewer's picture) and
the phone Menu's account card. Log out is on the member's own profile, under
Roster, behind `LogOutDialog`, the one confirmation the Menu shares; an account
with no profile to open keeps `LoginDropdown`, which is what still holds its Log
out from `lg`. History
→ Franchises is the leaderboards now, and a row navigates here;
`LeagueHistoryManager` no longer holds a selected franchise. The page
(`src/components/profile/ProfilePage.jsx`) is the hero, `TrophyCase`, then
`history/franchises/FranchiseProfile.jsx`, which is the stats half.

- **The row is the franchise's, not the account's.** `franchise_profiles` is
  keyed on `franchise_id`, because the page exists for a franchise with no
  account and two accounts can speak for one franchise
  (`20261102120000_franchise_profiles.sql`).
- **Who may edit is `franchise_accounts`, never a display name.** Everything
  else ties an account to a team by comparing `user_metadata` with
  `teams.owner`, which is fine for deciding what to unmask and not for deciding
  who may write: a member can retype that name. Only an admin writes the link,
  through `set_franchise_account()`, in **Settings → Franchises**. A new member
  has no link until an admin makes one; the migration seeded the existing
  accounts. `supabase/tests/database/franchise_profiles.test.sql` holds it.
- **`can_edit_franchise_profile()` is the rule**: an admin, or an approved
  member linked to the franchise. Reads are `is_approved_member()`, so RLS, not
  the shell, is what hides a bio from a signed-out caller. An admin edits every
  field of any profile. There is no DELETE policy: clearing is an UPDATE to
  nulls.
- **Avatars are a public bucket, `profile-avatars`,** so `<img src>` works on
  every chip without signing a URL; paths are `<franchise id>/<uuid>.<ext>`.
  Writes go through `can_edit_avatar_path()`, which pgTAP can test even though
  CI has no storage schema. `utils/avatarImage.js` centre-crops to 256px in the
  browser; the bucket's 1 MB and type limits are what hold. A replaced file is
  removed best-effort, once the row no longer points at it.
- **An ESPN logo is a pointer.** The browser cannot read ESPN (the league is
  private and the cookies live in the sync), so the rosters step stores
  `teams.espn_logo_url` through `upsertTeamsFromESPN`, and `avatar_source =
  'espn'` means "this franchise's newest logo". So a logo change lands on its
  own, and the button only appears to work once a sync has run.
- **The hero carries the current season's standing** (`SeasonFigures`, over the
  pure `utils/profile/seasonStanding.js`): power rank, place in the division,
  points for and FAAB left, off the actual week's rankings, the standings RPC and
  the season's team, the keys those tabs already hold. Present tense, so the week
  control does not move it. A franchise with no team this season shows none.
- **Every trade is on the page, with a total per partner**
  (`profile/FranchiseTrades.jsx`). `tradesForRow` and `tradePartnersOf` over the
  record book's own query key, which the trophy case already holds, so it fetches
  nothing and cannot disagree with Records: the list is what "Most trades" opens
  to (`records/TradeList.jsx`, one component), and the totals are what "Most
  frequent trade partners" counts. A franchise that has never traded has no
  section.
- **`TeamAvatar` draws the avatar everywhere, through
  `FranchiseAvatarsContext`,** which also answers `useCanOpenProfiles()` for
  `TeamLink`. A context so both primitives stay plain with no provider. It hands
  nothing to a viewer who sees masked names: a face would unmask the row.
- **`TeamLink` is how a name links** (`TeamIdentityLink` for a whole identity).
  An approved member gets the profile; anyone else gets `fallbackTo`, or plain
  text. It stops click propagation, so a clickable row behind it does not also
  fire. **Not in a `<button>`**: a pick'em or bracket slot is a radio whose
  press means "pick this team", and an anchor cannot nest there. Chart axes,
  form labels and whole-row links (recent form, record cards) stay as they are.
- **Division titles are worked out, not stored**
  (`utils/profile/trophyCase.js::deriveDivisionTitles`): the best regular-season
  record in each division of a completed season, by the canonical sort. The
  shelf counts them, and below it the franchise's 1 seeds and punishments, each
  with the week it was locked (`locksHeldBy`).
- **Records held are every #1, good or bad**, ties included, regular season for
  game records: `recordsHeldBy` over the record book's own query key. A row
  links to its card only for a viewer who can open History.
- **A member who sees masked names gets the masked page**, with no bio or
  avatar: that is what the masking hides. An approved account whose display name
  matches no owner is in that state until the name is fixed.

### The franchise profile opens week by week

Below its season table, a franchise profile has **Week by week**
(`src/components/history/franchises/weeks/`): pick a season (from the table or
the section's picker) and a week, and see the franchise as it stood then —
result, power rank and standing by record, the lineup with each player's
opponent, TDs and in-league rank, why the snapshot ranked it there, and the
moves it made. Every player opens his page (see "A player opens his page"),
which replaced the sheet that used to open here. Any approved member can open any franchise;
names go through the masking helpers like everywhere else. The franchise picker above
the hero switches without the round trip to the leaderboards.

- **One read per season, league-wide.** `history.getSeasonWeekSource` reads the
  season's teams, games, `player_week_stats`, `team_week_lineups`,
  `power_rankings_history` and `transaction_events` once, cached under
  `qk.history.seasonWeeks(seasonId)`; `buildSeasonIndex` indexes it in
  `select`. Switching franchise inside a season fetches nothing, and a
  player's weekly rank needs the league anyway. A completed season is cached
  for good; the active one refetches on focus.
- **Nothing is year-gated, so next season needs no code.** The seasons come from
  the franchise's season history, the weeks from the season row plus the rows
  that exist, and each part of a week appears when its table has a row for it.
  `utils/franchiseWeeks.js` is the pure half and its tests include a season
  with a year nobody has played.
- **A postseason week is named by its game, not the calendar.**
  `gamePhaseLabel` reads `games.type`: the calendar calls the last week
  "Championship" for everybody, and for most of the league it is a
  consolation game.
- **A settled zero with no stat line is "did not play".** A settled week stores
  0 for every rostered player, including the one on IR. The lineup shows
  that 0, because ESPN's matchup counted it. `appeared` keeps those weeks out
  of player ranks, averages and best/worst, so an injury does not read as a
  bad game.
- **"Rank that week" is among players on a league roster that week**, the only
  players stored, and the sheet says so. No projections anywhere: nobody
  archived them.
- **The season is two charts: power rank (orange) when the season has any
  snapshot, and standing by record (blue, `--chart-2`) always, beneath it.**
  Each point carries the week's W/L above it. They were one chart that chose
  its series with `arc.some(powerRank)`, so a season with *some* snapshots
  plotted power rank alone and the line stopped where the snapshots did.
  A snapshot's week N is the ranking *going into* week N (week 1 rows have 0
  games played), while standing at week N is *after* week N's game.
- **2025's power ranks are all reconstructed, in the current formula.** It was
  snapshotted by hand for weeks 1-6 only (`manual`, 2025-10-07, the retired
  `*_score` columns) and never again — the weekly cron came with the 2026
  refactor. On 2026-09-27 `backfill-power-rankings 2025 --replace` rewrote
  every week on the historical path (`saveHistoricalPowerRankingsSnapshot` →
  `calculateRankingsForViewedWeek`) as `snapshot_type = 'backfill'`
  (`20260927120000_power_rankings_backfill_snapshot_type.sql`), so the season
  is one formula. **Week 1 has no row on purpose**: going into it nobody has
  played, the projections the live snapshot would use were never archived,
  and all fourteen teams rate exactly 50 — any order would be the sort's. The
  writer stores nothing for a week whose ratings are all equal. The live
  snapshot writer cannot backfill: it reads today's rosters, projections and
  FPI. 2020-24 have no snapshots and chart standing only.
- **The lineup is one grid** (`LINEUP_GRID` in `WeekDossier.jsx`): header,
  starters and bench share a column template and every cell always renders,
  so a row without a TD or a rank cannot shift the columns after it. The NFL
  team is tinted by `utils/nflTeamColors.js` (each team's hue in oklch, lifted
  to a lightness that reads on black). **Wk rank** is the player's rank at his
  position that week only, heat-mapped by `rankTier` — which fifth of that
  position's pool he fell in, not the raw number, because QB16 of 25 and RB16
  of 60 are different weeks.
- **`getPlayerWeekStats` is paged** (`selectAll`). A season passes 1,000
  `player_week_stats` rows during week 6; before 2026-09-27 the read was a
  plain select, so every ranking from week 7 on — the live tab and the weekly
  snapshot included — got weeks 1-5 and froze its roster components there.

### The record book is computed on read

History → Records is every record as a leaderboard — top 5, opening to 20 (10
with one season picked) — on two tabs: **All-Time** (careers, and streaks that
cross seasons) and **Single Season** (team-seasons, single games, in-season
streaks, with a season picker). It replaced `v_record_book` and the helpers that
named one winner per question. Three layers, each with one job:

- `services/db/history.js::getRecordBookSource` reads seasons, teams, games
  (with `is_blowout`/`is_close`), `transactions`, trades and winning bids from
  `transaction_events`, and `team_week_lineups`. **Everything that can pass
  PostgREST's silent 1,000-row cap goes through `services/db/paging.js::selectAll`**
  — `v_game_results` passed it in 2026, and a plain select returns the first
  thousand with no error.
- `utils/recordBook/` is pure and computes raw rows (`book.career[key]`,
  `book.season[key]`); `rankRows` ranks them at render time with competition
  ranking (1, 2, 2, 4), because one row set serves a record and its opposite and
  the season filter should cost nothing. `useRecordBook` runs `buildRecordBook`
  in `select`, so the book is computed once per fetch.
- `src/components/history/records/recordCatalog.js` names every record, its
  section, direction and format, in display order. Opposites sit together;
  there is no best/dubious split.

Rules that are load-bearing:

- **Records are regular-season games.** Game records carry `phase` and the card
  offers a Regular / Playoffs toggle; consolation games are in neither.
- **Season totals are completed seasons only**, or two weeks of an active
  season hold every "fewest" record. Games and streaks include the season in
  progress.
- **Blowout and narrow are the trigger's flags** (≥30, ≤5), and
  `THRESHOLDS.blowout/close` in `types/index.js` equal them. They were 25/7, so
  the ranking and the stored flags disagreed.
- **Every franchise ranks, whatever its sample.** No record has a minimum
  games or weeks played — the league asked for that over a board that hides
  whoever has played least, so a one-season franchise sits on the career win %
  board. And because the league has fewer franchises than an opened list
  shows, All-Time rate records are one neutral list ("Win %", "Points per
  game", "Lineup efficiency") rather than a best and a worst; Single Season
  keeps both ends, since its ~100 team-seasons never reach the bottom in 20.
- **"Most trades" carries no note.** It used to say the commissioner's count
  was inflated by trades executed for other managers; that was a reading of
  the hidden-trade bug (every stored trade had the commissioner on a side),
  and it went with the fix on 2026-11-02.
- **A trade record's row opens to its trades** (`expandsTrades` in the
  catalog) instead of linking to the franchise — "Most trades" and "Most
  frequent trade partners", on both tabs. `tradesForRow` picks a row's out of
  `book.trades`: the week and processed date, each side's players received,
  and the drop that made room. **A trade is a `TRADE_ACCEPT` between at least
  two franchises.** A `TRADE_ACCEPT` row with no items, or with only the
  roster-space drop, is how ESPN's week view shows another team's trade to an
  outsider (see "ESPN shows a trade only to the teams in it" under "Lineups
  and transactions go back to 2020"); `buildTrades` keeps any such row out of
  the lists and the partner record, and `parseTransactionData` applies the
  same rule to `transactions.trades`. Until 2026-09-15 it did not, and six
  franchise-seasons each counted one of those rows as a trade. Where a count
  still runs past its listed trades — a season counted but not yet stored move
  by move — the list says how many more.
- **Unknown is absent, never zero**, the power ranking's rule again: a season
  with no lineup data has no lineup rows. Counts ranked high-to-low hide zeros
  (`hidesZero`).
- **League-wide records are the league as one team** (Single Season → League-wide):
  every team's figures added together, one row per regular-season week or per
  completed season, with no franchise behind the row and nothing to click. A
  week counts only once every team in that season has a scored game in it (the
  source reads scored games only, so a half-played week would otherwise hold
  every "lowest" record); league bench points need every team's lineup that
  week. Season rows are `perSeason` in the catalog and are left out when one
  season is picked, since a list of one ranks nothing. League trades count
  `book.trades`, not `transactions.trades`, which counts each trade once per side.
- **Luck** is wins minus all-play expected wins (all-play win share × games);
  **schedule strength** is the opponents' season PPG; a streak across seasons
  breaks on a season the franchise sat out.
- **Last place is the bottom of the regular-season standings**, by the sort
  that names first: record, then points for (`compareStandings`). Never the
  worst `final_rank`, which the consolation bracket decides: that named the wrong
  team in four of the first six seasons, and a 6-7 team in 2020. The stat
  comparison, the matchup facts and the chat's `regular_season_rank` read the
  same rule. Playoffs count only where a record says so.
- **Rivalry Week is week 14 every season, and week 4 as well from 2025**
  (`isRivalryWeek`), counted over regular-season games only — 2020's regular
  season ended at week 13, so its week 14 was the first playoff round and 2020
  has no rivalry week. A **first-round exit** is a `playoff_first_round` loss.
  Week 1, rivalry and first-round rows carry that occasion's own W–L as
  `record`, not the career record.
- **The title-run streak** is a champion's (`playoff_finish = 'champion'`)
  consecutive wins ending at its `playoff_championship` win, counted within
  the title season across regular-season and bracket games. A tie breaks it;
  a bye is not a game and does not.
- Masking goes through `getMaskedFranchiseName`/`canViewFullData`, and a masked
  viewer's avatar is keyed on the masked name, since initials come from owners.

**A row new to a top five is highlighted**, yellow (`warning`), on both tabs.
`utils/recordBook/newRecords.js` is the one definition, shared with the home
carousel's *New this week*: `topFive` and `rowIdentity` for both, and
`newRowIds` for this page.

- **A top five is a place, not five rows.** Competition ranking means more than
  five rows can hold a place in it, and a tie lists the earlier achievement
  first, so the row cut off at five is always the newest. Until 2026-11-02 the
  home widget cut there, and missed any new row that tied its way in.
- **The window is `book.recentYears`**: the active season and the one before
  it, from the season rows, never a hardcoded year. It reads `is_active` rather
  than taking the two newest rows, because next year's row is often created
  early.
- **A row with a moment is new by its year; a row without one is new by entry.**
  `recordSetYear` dates a team-season, game, bid, week or lock, and a streak by
  the season it ended in. A career total and an all-time trade pair only grow,
  so they have no year. They are new if they are in the top five now and were
  not going into the window, which is the book built by `beforeSeason`. Climbing
  inside the top five does not count, or every leader would be marked every
  week. Whole seasons can be subtracted from transaction counts, so unlike the
  home slot, those records are included. With no season before the window there
  is no `before` book, and no career row is new.
- **Season totals are completed seasons only, so a 2026 season-total row cannot
  appear yet.** That is the rule above, not a miss: 2026 shows up on games,
  streaks, league weeks and career rows until `finalize_season` runs.
- **Measured on the whole board, always.** With a season picked a card ranks
  that season alone, but a row keeps its mark from the all-time board, and a
  game card's Regular / Playoffs toggle measures the phase it shows.
- **A marked row is always listed.** It stays on the card past the five a shut
  card shows and past the twenty an open one does, so a record with many ties
  can run long. `useRecordBooks` runs `buildRecordBooks` in `select`, and
  `useRecordBook` stays one book, since the trophy case has no use for the second.

**History → Awards is league-voted awards only.** `shapeAwards` keeps
`source = 'ballot' and category = 'voted'`, so the gallery, a season and a
franchise profile agree, and "Most decorated" counts only what a ballot
decided. The admin's hand-entered stat awards (`category = 'non-voted'`, e.g.
"Survivor (lowest PA)") stay in the table for the Awards tab; each has a record
now. Three have no data to become one: injuries ("INOVA"), and the Monday-night
comeback and collapse awards, which need intra-week scoring.

**History's season detail** carries the season's division winners, 1 seed and
punishment above its standings. Both come from the season's own teams, so they
mask as the standings do.

**Head-to-head detail** is `headtohead/matchupSummary.js` (pure, tested) over
`getMatchupHistory`, which now reports `isRegular`/`isConsolation`: series,
record by phase, win %, points, average and highest scores, biggest win,
longest win streak, the notable games, the last five meetings and every
meeting. `MatchupDetail.jsx` draws it on the home page's field
(`ui/field-backdrop.jsx`). **The names stick under the app header for the whole
page and every section keeps their two columns** (`SIDES_GRID`), so a score's
column says whose it is and no caption has to. The bar must stay a direct child
of the page's column, because a sticky element stops at the end of its parent,
and its `top` is the app header's height. The page is held to `max-w-3xl`: at
desktop width the two columns are too far apart to compare.

### How seasons were decided

The Statistics view of the Statistics tab has **How seasons were decided**
(`src/components/statistics/situations/LeagueSituations.jsx`) above Compare
stats: who locked the 1 seed and the punishment and when, how seasons ended by
starting record, each punishee's path, and the score bands by season. It is
league history, so like Compare stats it is in place before the season's first
game. `utils/recordBook/situations.js` is the pure half. `buildRecordBook` turns
it into rows and `useSituations` reads it on the record book's own query key.

- **Punishment is last place in the regular season**, by the canonical sort.
  It is not the worst `final_rank`, which the consolation bracket settles: over
  2020-25 those named different teams in four seasons of six. `lastPlaces` (the
  record and the comparison stat) reads the standings for that reason, and
  `final_rank` stays what it was.
- **The 1 seed is first in the regular season.** Every stored `playoff_seed = 1`
  is that team, under both seeding rules.
- **`lockedEnds` is exact and needs no schedule.** First place is lost only if
  a rival catches the leader, and the worst case against any one rival (the
  leader loses out, the rival wins out) is always a possible outcome, so each
  rival is checked alone. `mathematicalStatus` cannot answer this. It asks who
  makes a six-team field, which is why it tries outcomes and why its fallback
  bound can be late. Last place is the mirror.
- **A level record is not a lock while games remain.** The tiebreak is points
  for, which is still to be scored, the same reasoning as
  `mathematicalStatus`. So a season that comes down to points locks in its final
  week and says so (`onPoints`). With nothing left, `compareStandings` decides.
- **`oneSeedLock` / `punishmentLock` rows include a season in progress once it
  has locked.** A lock is a result, like a game. Nothing else about that season
  counts: starts and team-season bands are completed seasons only.
- **Division titles have two definitions that must agree:**
  `deriveDivisionTitles` (the trophy case and season detail, from
  `v_team_standings`) and `markSeasonHonours` / `buildComparisonFacts` (the
  record and the stat, from the games). Both are the canonical sort within a
  season's own divisions.
- **`SCORE_BANDS` is the one list of bands.** Regular-season games; sub-100 is
  under 100 and each upper band is that score or more, so 130+ includes 160+.
  Add a band there and the records, comparison stat and table all gain it.

### The stat comparison is the record book's facts, re-cut

The Statistics view of the Statistics tab (`/rankings?view=statistics`, see
"Statistics is one tab with the rankings") ends with **Compare stats**
(`src/components/statistics/compare/StatComparison.jsx`), below the season's
charts and in place even before the season's first game — it is league
history, not this season. It offers around fifty
team stats (record, scoring, luck & schedule, lineups, postseason,
transactions) for any franchises over any seasons. The chart type is chosen
from the selection. Rules that are load-bearing:

- **One fetch, shared with Records.** `useStatComparison` uses the record
  book's own query key (`qk.history.recordBook`) with its own `select`
  (`buildComparisonFacts`). Opening either surface after the other fetches
  nothing. The card also passes `enabled` only once it is near the viewport
  (`src/hooks/use-near-viewport.js`), because it sits below the
  Statistics view's fold. A hidden page never gets an `IntersectionObserver` callback,
  so a background preview tab shows the skeleton; that is expected.
- **One definition.** `utils/statComparison/facts.js` builds on the record
  book's exported `buildSides` + `markWeeks`, so a blowout, a phase, an
  all-play win and an attached lineup mean the same thing in both places.
  `utils/__tests__/statComparison.test.js` holds every stat whose id matches a
  record-book key to that key's season and career rows. Name a new stat after
  its record-book key when one exists, and never reuse a key for something
  else: `winMargin` there is the biggest single margin, which is why the
  average here is `avgWinMargin`.
- **Sum the components, then compute.** Each catalog stat
  (`utils/statComparison/catalog.js`) maps a fact to additive components
  (or `max`/`min` via `combine`) plus one `value` function. Win % over three
  seasons is (W + T/2) / GP over all their games, never an average of three
  percentages. That is what keeps a week, a running line, a season, a set of
  seasons and all-time mutually consistent.
- **`resolveView` picks the chart** (`utils/statComparison/view.js`, tested):

  | Selection | Views |
  |---|---|
  | one season, weekly stat | week-by-week lines · season-total bars |
  | one season, season-only stat | bars |
  | some seasons | season-by-season lines · combined bars |
  | all seasons | all-time bars · season-by-season lines |
  | a second stat | a scatter, total or per season, never week by week |

  A count over several seasons offers **Per season**. It divides by the
  seasons that contributed, so a two-season franchise is not ranked against
  seven seasons' totals.
- **Placements are completed seasons only**, the record book's rule. The
  exception is the regular-season finish, which counts a season in progress
  where it stands.
- **Unknown is absent.** A franchise with no figure (no lineups, no
  transactions row, no wins for an average winning margin) is listed under
  "No data", never drawn as zero.
- **Live-only numbers are out by design.** Projections, FPI, playoff odds and
  the power rating have no history: `power_rankings_history` starts in 2025.

### FAAB is a ledger, and bids alone do not add up

A team's bids can run past the budget, because bids are not the whole story:
teams trade FAAB, and the commissioner awards it for pick'ems, takes and the
like. `utils/faabLedger.js` is the pure half, and each line has its own source:

| Line | Source | Stored |
|---|---|---|
| Budget | `settings.acquisitionSettings.acquisitionBudget` | `transactions.faab_budget` |
| Spent | winning bids, as ever | `transactions.faab_spent` |
| Traded | ESPN's activity feed, message 290 | `transactions.faab_traded_in` / `_out` |
| Awarded | what is left of ESPN's counter | `transactions.faab_awarded` |
| Left | budget minus ESPN's counter | `teams.faab_remaining` |

`counter = bids - tradedIn + tradedOut - awarded`, where the counter is
`transactionCounter.acquisitionBudgetSpent`, the number ESPN enforces. So
`budget + awarded + traded - spent` is ESPN's left by construction. `useFaabLedger`
reads the ledger, and `ui/faab-breakdown.jsx` draws it on the Teams cards and the
profile hero. The tables (Power Rankings on the live week, the standings drawer,
both home tables) show `teams.faab_remaining`, which needs no join.

- **The amounts are only in the feed.** A trade's transaction row has an
  `ACQUISITION_BUDGET_TRADE` item saying who sent FAAB to whom, and no amount.
  `fetchFaabTransfers` reads
  `/communication/?view=kona_league_communication`, a different endpoint, cookied.
  Only message 290 moved anything: 284 is an accepted proposal, 286 an offer and
  289 a veto, and their amounts are right there to double-count. 290's `targetId`
  is the dollars.
- **Awarded is net and derived, because ESPN keeps no amounts.** The commissioner's
  edit shows in the feed as message 167 under `ACTIVITY_SETTINGS`, naming the team
  and nothing else, so it cannot be split into pick'em prizes and take payouts. A
  take-back shows as a negative. Verified on 2026-11-02: the remainder was
  non-negative for all 14 teams, zero for exactly the four teams with no 167, and
  non-zero for the ten with one, including a team traded out of $30 that came to
  $0.
- **Both are written by the transactions step**, from `syncTransactions`' one
  fetch plus one feed read. Not the rosters step, which skips the playoffs: FAAB
  left would stop at week 14 while spending carried on. The daily refresh runs it,
  so the figures follow each waiver run. `scripts/backfill-transactions.js` runs
  the same path, so past seasons get a ledger by running it; none has yet.
- **A failed feed costs the ledger's next update and nothing else.** The columns
  are left out of the upsert rather than nulled, and FAAB left needs no feed.
- **NULL is unknown, never 0**, and 0 is a real answer. A table with no figures
  at all drops the column, which is what a past season in the drawer gets.
- **Records keep meaning bids.** "Most FAAB spent" is `faab_spent`, unchanged.
- **Each trade carries the FAAB it moved**
  (`20261106120000_transaction_events_faab.sql`: `faab_amount`,
  `faab_from_franchise_id`, `faab_to_franchise_id` on `transaction_events`).
  The feed's message 290 sits in the trade's own topic, whose `targetId` is
  the trade's transaction id, so `parseFaabTransfers` returns `tradeId` and
  `parseTransactionEvents` puts the amount on the trade. The direction comes
  from the trade's `ACQUISITION_BUDGET_TRADE` item, which has player id 0 and
  is no longer listed among `espn_player_ids` (it read "Unknown player" on
  every 2026 trade list). A trade with the direction and no feed (a past
  season's, or a feed that failed) stores the franchises with a NULL amount.
  The record book's trades (`faab`, and `faabReceived` / `faabSent` per side),
  `TradeList` and the week's moves (`faabIn` / `faabOut`) show it. ESPN
  allowed FAAB in trades from 2026, so nothing earlier needs a backfill: the
  2026 rows get theirs from the first sync after the migration applies.
- **The standings RPC has no FAAB.** `StandingsMini` and the drawer read it off
  the season's own teams. `faabOf` takes either shape.
- **Left is a figure about today,** so `PowerRankingsTable` drops it for a past
  week (`showFaab`).

### Lineups and transactions go back to 2020

Two tables the record book needs, both written beside rows the sync already
writes, both backfilled for 2020-25:

- **`team_week_lineups`** — per team per settled week: starter points, optimal
  points (`optimalLineupPoints`, the single definition, via
  `services/lineupSummary.js`), generated `bench_points`, and starters who
  scored. Written by `upsertPlayerWeekStats` in the same call as
  `player_week_stats`, and only when every starter is a result.
- **`transaction_events`** — each executed free-agent add, waiver claim and
  accepted trade, with its bid and every franchise it moved a player between.
  Written by `services/db/transactionEvents.js` from the same `mTransactions2`
  fetch that `syncTransactions` counts into `transactions`, by the same
  EXECUTED / TRADE_ACCEPT predicates, so the counts and the detail agree —
  verified: event-derived trades equal `transactions.trades` for every team
  2020-25, and bids sum to `faab_spent` every season.
  `player_from_franchise_ids` / `player_to_franchise_ids`
  (`20260915170000_transaction_event_player_moves.sql`) say which way each
  player went, aligned index for index with `espn_player_ids`: a null element
  is ESPN's free-agent pool, and a null column is a row written before
  direction was stored, which the record book lists without sides rather than
  guessing one.

**ESPN shows a trade only to the teams in it.** `mTransactions2`, the week
view the sync reads, describes an executed trade in full only when the
cookies' owner is a side of it. Every other team's trade comes back as a
`TRADE_ACCEPT` with no items, or with just the drop that made room, so read
through one member's cookies the league had 37 trades on file where it had
made 170 (2020 through 2026 week 8, measured 2026-11-02: 4 of 36 in 2020, 2
of 14, 3 of 11, 4 of 16, 7 of 31, 13 of 40, 4 of 22), and every one stored
had Humza on a side. The activity feed is no help for history: ESPN keeps a
communication group for the active season only, and every past season
answers 404. What does work is the player card view, `kona_playercard`:
each player's own transaction history, every leg of every trade, whoever
asks, by the same transaction ids. So `fetchSeasonTransactions` cards every
player the week view's items name (drafted, added, dropped or traded, which
is everyone who was ever on a roster; checked against `player_week_stats`
for 2020-26) in batches of `CARD_BATCH`, and `mergeCardTrades` puts each
trade back by id. This is cwendt94/espn-api's `fill_trade_items`. A failed
card batch fails the step, because a partial set of trades written over a
complete one lowers `transactions.trades`. `parseTransactionEvents` stores
no `TRADE_ACCEPT` without a TRADE leg: such a row is an outsider's view of a
trade, not a trade. The 2026 count was checked against the activity feed's
22 trade topics, and the 2024 visible rows' items against their card copies.

`scripts/backfill-transactions.js` and `scripts/backfill-player-week-stats.js`
run the sync's own `syncTransactions` / `syncPlayerStats` over past seasons
(`[year] [week] --dry-run`). What the 2026-09-15 backfill left: **2024 week 1
has no lineups and never will** — the league was wiped and restarted on ESPN
after that week was played, so ESPN has no rosters for it (14 team-weeks). Its
scores are the hand-entered results confirmed by the admin (see the
`hand_entered` rule under "One path from ESPN into `games`"), so every
game-based record, standing and head-to-head count includes the week, and only
the lineup records do not. In four
team-weeks (2020 wk3, wk5; 2023 wk14 ×2) the starters sum 2–3.4 below the final
score — a stat correction applied to the matchup and not the player lines.
Backfilling `player_week_stats` also means a live power-ranking view of a
2020-25 week now has the roster components it used to drop as unknown; stored
snapshots are untouched.

### The pick'em deadline follows the NFL calendar

A week's picks and TD parlay close at the season's `pickem_close_*` time,
Thursday 8 PM ET, or **15 minutes before the week's first kickoff if that comes
sooner** (`20261105120000_pick_em_deadline_first_kickoff.sql`). A normal Thursday
8:15 game lands on the same 8 PM. The NFL does not always open a week on Thursday
now: in 2026 week 1 opened on a Wednesday (set by hand) and week 12 opens on the
Wednesday before Thanksgiving, where the old deadline sat a day and four games
after the first kickoff. An early Thursday game moves the deadline the same way.

- **`create_pick_em_week` is the one place this is decided,** because only the
  database can see `nfl_schedule`. It writes `submission_closes_at`, and both
  forms' RPCs, the parlay and every client read that column. The client-side
  `derivePickEmSchedule` knows only the season's time; it is a fallback for a week
  with no row, and must never be passed to the RPC.
- **A deadline passed in is left alone,** because that is a person choosing. So
  `createPickEmWeek` (the admin's button) sends nulls unless given a schedule, like
  `ensurePickEmWeek`. It used to send the browser's Thursday 8 PM, which would have
  gone round the rule.
- **Decided when the row is created,** Tuesday at 05:00 ET. Every week's calendar
  is on file by then, since the sync imports the whole season, and a kickoff moved
  later is not followed. A `start_time_tbd` row is skipped: its time is ESPN's
  placeholder. A week with no calendar keeps the season's time.
- **Other days are fine as they are.** Friday and Saturday games come after the
  deadline, and every live feed reads kickoffs: `services/gameWindows.js` opens a
  window on any day with a game, for `live-scores` and `parlay-live` alike.
  `supabase/tests/database/pick_em_deadline.test.sql` holds the rule.

### One matchup card, on every Pick'ems surface

`MatchupPickCard` is the card on Make Picks, Results and the home panel (`compact`,
no lineups). It replaced two lists over the same games, "Research matchups" and a
card with the two buttons, and a finished game used to fall off the page. Each side
is still the radio, carrying the owner, the record and the score. Under the pair sit
the viewer's chip, how the league picked once the window has closed, and the
lineups. A finished game stays, locked, with its W.

- **`useMatchupBoard` is one read for the page:** lineups through `useLineupsForWeek`,
  the opponents, and a chip per game. Fourteen cards share it, on keys Schedule and
  the hero already hold.
- **Nothing inside a side may be a block.** A side is a button, which is why
  `LiveSideNote` takes `as`.
- **Once the window closes a pick is what was submitted** (`submittedSelections`). A
  draft nobody sent is not selected and earns no chip. Both pages decide this the same
  way, and it is a page-level decision: the form still holds the draft.
- **Chips are the viewer's own picks only,** and Results → Pick Breakdown stays as it
  is. The home tile reads "5 of 7 safe · 1 in danger" while the week is live.

**`pickOutlook.js` turns a game into a chip and a reason.** The margin is each side's
live projection; the uncertainty is each remaining starter's spread, shrunk by how much
of his game is left (`fractionLeft`). That gives a probability, and the probability
picks Safe (90% or better), On track, Coin flip (40-60%), In danger or Upset alert.
Locked, Lost, Hit and Miss need no probability: the arithmetic is finished. Before
kickoff only **Underdog pick** shows, at 8 points behind on projection.

- **A chip never reads red while the pick can still hit.** Only Lost and Miss are
  destructive.
- **A trailing pick says what it needs,** even when the opponent has finished. "Opponent
  has nobody left" is for a lead.
- **`POSITION_SPREADS` are measured,** by `npm run calibrate-outlook-spreads`, and go in
  by hand so a person looks at a change that moves every chip. Summed across a lineup
  they gave 22.7 points of spread against the 22.0 teams actually missed by over weeks
  1-7 of 2026, so the width is right. The middle is softer: pregame favourites won 23 of
  48 games, and those favoured by 8 or more 9 of 22. So a chip early in a game is a weak
  signal, and it sharpens as points replace projections. The thresholds are a first
  guess, to be tuned after a live Sunday.

### Pick'ems pays one place, twice a season

The season splits into two in-season tourneys — weeks 1-8 for $20 FAAB in the
current year, weeks 9-17 for $20 FAAB in the next — each needing at least five
weeks entered to be eligible. `src/components/pickems/tourneys.js` is the one
statement of that, rendered by `TourneyNote.jsx` on both the Make Picks page
and the Standings tab. Two copies of a prize rule is how the page ends up
promising something the league is not paying. Nothing enforces it: the prize is
settled between people, and `totalWeeksParticipated` is the number the floor is
read against.

**The Standings tab has three views: Weeks 1–8, Weeks 9–17 and Season-long**
(`STANDINGS_SCOPES` in `tourneys.js`). Each is the same two cards over fewer
picks.

- **One read, three views.** `getAllSeasonPicks` tags each pick with its
  `weekNumber`, `picksInScope` filters it, and the pure
  `buildPickEmStandings` (`pickEmStandings.js`) and the team popularity both run
  over the result. So changing tab fetches nothing, and a card's standings and
  popularity cannot be about different weeks. `getSeasonPickEmStandings` went:
  it read every week twice to build the one view.
- **It opens on the tourney in progress, then the season.**
  `defaultStandingsScopeId` reads `useActualWeek()`, never the viewed week,
  because "in progress" is present tense. That week stops at the season's last,
  so it cannot say the season is over: the switch to Season-long is
  `newestFinishedWeek` reaching week 17, or the finalized season. A choice lasts
  until the member leaves the tab.
- **The trophy follows points here and does not know the floor.** A member under
  five weeks can top a tourney's table and still not be paid, which is what
  `tourneyWinners`, and so the winners' push, says. Unlikely when the score is a
  total, but the table is not the ruling.

**A record is counted against the games played, never the picks entered.**
`isDecided` in `src/components/pickems/pickEmStandings.js` is the single
definition — a pick is decided once its game is `is_completed`, the same
condition `isCorrect` already carries — and both `getWeeklyPickEmScores` and
`buildPickEmStandings` divide by `decidedPicks`/`totalDecidedPicks` rather
than `totalPicks`. A member who had gone 5-from-7 in week 1 and entered week 2
before kickoff read as **5/14 at 35.7%**: a record they could not have had,
which fell every Tuesday as the new week's picks landed and climbed back
through the weekend. `totalPicks` still travels, because the gap between the
two is what the tables show as "N pending".

**Percent alone cannot mean "perfect".** A week one game in is 1-from-1 and so
is 100%. `getWeeklyPickEmScores` reports `isComplete` (every entered pick
decided), and everything meaning *perfect* checks it — `perfectWeeks` in the
season standings, and the Results tab's own tile, which would otherwise credit
a perfect week on Thursday and take it back on Sunday. Participation is the
other way round: `totalWeeksParticipated` counts weeks *entered*, because the
tourney floor is about submitting, not about being scored.

**The podium is one place wide, and everyone level on it has won.**
`getWeeklyPickEmScores` numbers its rows by array position, so a rank-based
read of a total hands the trophy to whichever of two tied members the sort
happened to put first — `rankSeasonStandings` (`seasonRanks.js`) ranks each
Standings view on points with competition
ranking (1, 2, 2, 4) and marks the tie, which is the "T-1st" the table shows.
It ranks on points alone: accuracy is the standings' *sort* tiebreak, not a
tiebreak for the prize. A season with no points scored has no leader. Second
and third carry their place as plain text — they wore ribbons of their own,
which said the league pays three places.

**The Submissions tab is a card per member, three across** — the same
`IndependentColumns` shape as Teams. It used to redraw the *picker* read-only,
two 15rem team buttons per matchup down the page, which came to roughly 6,000px
of scrolling to answer "who hasn't picked yet". Both teams and both owners are
still on every line.

- **Every card draws the same rows, so two cards compare line by line.**
  `submissionMatchups` (`submissionBoard.js`, pure and tested) is the form's
  matchups in the form's order, and team 1 is always on the left. A matchup a
  member has no pick for still gets its row, reading "no pick" and never as a
  vote for team 1; a card that closed up around it would put every later row one
  line out from its neighbours.
- **The pick is a side, not a word.** The picked team is shaded and a chevron
  points at it, so which side survives without colour.
- **Once a game is scored its pick gets a mark and the card's count becomes
  "5/7 picks"**: the Results tab's Hit and Miss icons, and `submissionScore`,
  which is hits out of decided picks, the rule `getWeeklyPickEmScores` uses. So a
  part-scored week shows a part score and leaves the rest unmarked. A tie is a
  miss for everybody, as it is on Results. The result column is on every card or
  on none, so the team columns line up.

**How the league picked appears once the window closes.** Each matchup card shows
its own split, the share of the week's picks each side got, either end of one bar.
It replaced fourteen boxes in a 2×7 grid above the page. `useLeaguePickSplit` is the
read, and `LeaguePickSplitNote` is the explainer, inside the page's header card.
Before the window closes neither renders and no request goes out.

- **It follows the week across two pages.** A scored week swaps Make Picks for
  Results (`resultsAvailable`), so the same cards sit on Results, under the
  "Pick'ems Results" card and above the Weekly Results / Pick Breakdown tabs, where a
  green W (`WinnerMark`) marks each matchup's winner. Each page passes `closed`: Make
  Picks from its own status (the test the parlay's `isRevealed` makes), Results from
  `resultsAvailable`.
- **A W needs a completed game with a winner.** `won` in `summarizePickSplit`
  requires `isCompleted` as well as `winnerTeamId`, so an unscored game and a
  tie mark nobody. The explainer says "once the week is scored" until every
  matchup is decided.
- **The wait is the page's, not the database's.** `pick_em_submissions` is
  public-read, so holding the split back hides nothing from PostgREST. What it
  prevents is the split steering picks that can still change.
- **A share counts that game's picks, not everyone who submitted.**
  `summarizePickSplit` (`pickSplit.js`, pure and tested) keeps a matchup's two
  shares summing to 100 even if a game changed after somebody submitted. A game
  nobody picked has a `null` share, never 0%.
- **`isByeGame` in the same module is the only bye test.** The form uses it
  too, so the matchups in the row and the matchups on the form cannot disagree.

**The cog carries the admin's pending-approval count.** Settings is in neither
nav (`inNav: false`), so it has no notification dot of its own and Approvals is
a panel two clicks inside it — a member who signed up was invisible until the
admin went looking. `SettingsLink`'s `badgeCount` comes from the shell, off the
same `useMemberApprovals` query the panel reads, disabled for everyone else.
Below `lg` the same count is on the Menu's Settings row and summed into the
Menu button's badge.
The badge is `aria-hidden`, so the reason lives in the link's accessible name.

### The TD parlay is one row per member per week

Each member names one NFL player they think scores a touchdown. It lives at the
foot of the pick'ems form (`src/components/pickems/ParlayPickSection.jsx`) and
has **no deadline of its own**: `pick_em_weeks` supplies the window, the row's
existence supplies the activation, and the window is
`pickems/pickEmWindow.js::pickEmWindowState` — one definition, computed by
the form (or the home widget) and passed down rather than recomputed.
No pick'em week, no parlay — the section renders `null`. The viewer's own
pick, picker and draft are `ParlayMyPick`, which the home page renders too.

Three rules are the database's, not the UI's, and that is what makes them true:

- **Visibility is RLS, and as of
  `20260902150000_parlay_picks_visible_as_submitted` it is `USING (true)`.**
  The board shows a pick the moment it is submitted; it used to withhold the
  week until `submission_closes_at`, and that policy is gone. The change had to
  happen there and only there — "show them in the component" would have shown
  an empty list, exactly as "hide them in the component" would have hidden
  nothing, because the anon key reaches PostgREST directly. The own-row and
  privileged policies are left in place, subsumed but standing, so a future
  narrowing has something to fall back to. Shape matches
  `pick_em_submissions`, which has been public-read since the baseline: one
  form, one window, one visibility rule.
- **The deadline is `submit_td_parlay_pick`.** It raises outside
  `[submission_opens_at, submission_closes_at)`. There is **no user INSERT or
  UPDATE policy** on the table, so the RPC is the only write path.
  `submit_pick_em_picks` now carries the same guard, word for word
  (`20260902140000_pick_em_deadline_guard.sql`) — the two forms submit
  together, and a window meaning one thing for the parlay and another for the
  picks would be its own bug. Change one and change the other. Both (and
  `submit_playoff_picks`) also carry the `is_approved_member()` check, right
  after the sign-in check and before the week lookup — see "New accounts are
  approved".
- **The canonical name comes from `players`.** Pass `p_player_id` and the
  function looks the name up itself; pass only `p_player_name` and it stores the
  trimmed text. `player_name_raw` is NOT NULL either way, because the FK is
  `ON DELETE SET NULL` and a pick has to stay readable without the join.

A free-text pick is not a fallback for bad input. `players` only holds people
ESPN has rostered in this league, so the fringe goal-line back this parlay
invites may genuinely not be there.

**The board is one column per division, and the column is derived.** The league
runs a parlay per division, so `ParlayPickSection` splits the week's picks with
`utils/parlayDivisions.js` — a pure function over the league's existing identity
join, display name → `teams.owner` → `teams.division_id`. Nothing on
`td_parlay_picks` records a division and nothing should: the pick belongs to a
person, and which parlay that person is in is a fact about the season's teams.
The name comparison goes through `normalizeOwnerName`, shared with
`matchesTeamOwner`, because two spellings of "trim and lowercase" would seat
somebody in the wrong division rather than fail. A pick that matches no owner
lands in `unassigned` and renders under its own heading — a member's display
name is theirs to type, and filing them under a guessed division would
misreport who is competing with whom. Empty divisions still render, so the
board's shape does not change as picks arrive, and **a team with no pick is on
the board, greyed out**: each group carries `waiting`, the division's teams with
no pick that week, on both the Make Picks board and the TD Parlay tab. A
masked viewer's row is keyed on the team id, never the owner's name. Display names come attached to
the rows: `getParlayPicksForWeek` resolves them through `getUserDisplayNames`,
the way `getTakes` and the pick'ems submissions do, because a component
fetching them separately would paint once with every pick in the wrong column.

`scored_td` is nullable and **NULL means ungraded, not "no touchdown"** —
re-picking resets it to NULL, and the weekly sync's grader deliberately leaves
it NULL for every case it is not certain of. See "`scored_td` is written by the
sync's `parlayGrades` step" under the NFL-data notes below.

**The parlay commissioner is a role, not an admin** (the league's commissioner
and vice commissioner are two more rows in the same table, with no powers; see
"An autosub is a member's standing order"). `league_roles` +
`is_parlay_commissioner()` exist because admin is every power the app has,
and the parlay needs a person who grades it without gaining the league's
write paths. Grants are keyed on `user_id`, so they survive
an email change, and the admin assigns them in **Settings → Roles**
(`src/components/admin/LeagueRolesManager.jsx`) — the role changes hands and
more than one person can hold it, so it is a UI, not a migration. The picker's
member list comes from `list_league_members()`, whose `is_admin()` guard is in
its `WHERE` clause: a non-admin gets an empty list, not an error.
`isParlayCommissioner` on `useViewer()` folds the admin in; **never fold the
commissioner into `isAdmin`**.

**The TD Parlay tab is every member's, not the commissioner's**
(since 2026-09-29). `src/components/parlay/ParlayCommissionerDashboard.jsx`
keeps its name for history's sake, but it is a **tab inside Pick'ems, next to
Standings**, shown to everyone who can open Pick'ems — so its audience is the
Pick'ems tab's audience (approved members), and nothing on it is masked or
withheld: every pick, name, division column, grade and hit rate. The role's
only remaining trace on the page is the **Commissioner** badge. The gate it
used to carry hid nothing — `td_parlay_picks` has been `USING (true)` since
`20260902150000_parlay_picks_visible_as_submitted` — and kept members from a
view of their own competition. Do not gate it on `isParlayCommissioner`
again; the page no longer waits on `isParlayCommissionerLoading` either.
PickEmsManager lazy-loads it and passes `embedded`, which drops its
`PageHeader` so the page is not titled twice.

**Its week board is division columns too**, greyed teams and all, through the same
`groupPicksByDivision` the members' board uses — the league runs one parlay per
division, so seven picks in a column is the unit that hits or does not, and a
flat table sorted by name put two competitions in one list. The grouping matches
on `displayName`, which `getSeasonParlayPicks` does not carry, so the dashboard
attaches the names it already resolved rather than teaching the grouping a
second way in. **Season at a glance carries each member's TD hit rate**
(`parlay/hitRate.js`), over *graded* picks only: a NULL `scored_td` is ungraded,
so counting pending weeks as misses would report a season as worse than it is
and would move as the grader caught up rather than as the football happened.
Nothing graded is an em dash, not 0%.

`player_week_stats.pro_team_id` is the join key into `nfl_schedule`, and the
"vs BUF / @ KC / BYE" chips those slots were reserved for are now wired — see
"The NFL schedule is team-perspective, and a bye is a row" below.

### The NFL schedule is team-perspective, and a bye is a row

`nfl_schedule` is who each NFL team plays in each week. It exists because
nothing here could answer that, which left the parlay unable to say a pick was
on a bye and the research panel unable to say it either. Fed from ESPN's
`proTeamSchedules_wl` view by `services/espnNflScheduleFetcher.js` (public —
no cookies, unlike every other ESPN call here) through the pure
`services/espnNflScheduleMapper.js`, and written only by
`services/db/nflSchedule.js`.

- **Two rows per game and an explicit row per bye.** Every consumer asks the
  team-keyed question "who does team T play in week W", so the table answers it
  with one lookup. `opponent_pro_team_id IS NULL` is an *assertion* that the
  team is off; a missing row means the calendar does not cover them. Those must
  stay distinguishable — a bye inferred from a gap is indistinguishable from a
  fetch that dropped half the league, and the chip would tell a manager their
  starter has the week off when he is playing. `formatOpponent`
  (`utils/nflOpponent.js`) returns `null` for an absent entry and the chips
  render nothing, which is the whole point.
- **Both perspectives are emitted from one game object,** in one iteration of
  the mapper. ESPN lists every game twice, once under each team, and mapping
  those independently would let a payload where the copies disagree produce a
  schedule in which BUF plays KC but KC plays nobody. A unit test asserts the
  symmetry exhaustively, and `nfl_schedule_not_self` catches the rest at write
  time.
- **Keyed by `season_year`, not `season_id`.** The only key in `keys.js` that
  is. The NFL's calendar is league-independent, is the same for everybody, and
  exists for years we have no season row for — so there is no FK to `seasons`
  and no re-import per fantasy season.
- **The week span is derived, never assumed.** 2020 ran to 17 scoring periods
  and every season since has run to 18. `deriveWeekSpan` reads the highest
  period anybody plays in; hardcoding 18 would fabricate 32 bye rows for 2020.
- **No scores, by design.** That payload carries none — verified against the
  completed 2025 season. `stats_official` is the only completion signal it has,
  and it is the gate a future auto-grader waits on.
- **The domain is `nflSchedule`, not `schedule`,** because `schedule` is
  already the ESPN *import log* and a prefix meaning two things would let an
  invalidation reach the wrong one.
- **One fetch per season, everything else a `select` projection.** A season is
  ~576 rows. `useNflWeekSchedule` and `useNflOpponentMap` share
  `useNflSeasonSchedule`'s single cache entry so two chips on one page cannot
  disagree about the same week. There are no mutations — the cron writes it.
- Both ESPN crons re-import the **whole** active season, non-fatally, so a flexed
  kickoff lands within a day. It was weekly until the autosub lock came to depend
  on it: a game flexed on a Wednesday would have kept its old time until the next
  Tuesday, and a lock on the wrong time is the member's deadline moved.
- **What moved is reported, not just overwritten.** `diffNflSchedule` compares
  the stored rows with the fresh import before the upsert erases them, and the
  moved games land in `changes` on the step's `sync_runs` entry, one per game,
  which the Automations dashboard names in the run summary. Times compare as
  instants: Postgres returns `+00:00` where the mapper writes `.000Z`.

**`nfl_team_ratings` is the calendar's companion: how good each NFL team is.**
ESPN's Football Power Index, snapshotted per fantasy week because ESPN serves
current FPI only — the snapshots are what make past rankings reproducible.
Keyed by `season_year` like `nfl_schedule`, and for the same reason. The FPI
payload's team ids are ESPN's **NFL-side id space, not the fantasy
`proTeamId`** — `services/espnFpiMapper.js` joins by abbreviation (`WSH`→`WAS`
is the one live alias). Fed by `scripts/sync-nfl-ratings.js` /
the weekly sync's `nflRatings` step through `services/espnFpiFetcher.js`
(public, no cookies); written only by `services/db/nflTeamRatings.js`. The
documented fallback if the endpoint disappears is nflverse's `nfldata`
standings CSVs. The domain is `nflTeamRatings`; there is no query key — the
rankings queryFn consumes it inside the db layer, like player stats.

**Three surfaces render the chips**, all through `ui/opponent-chip.jsx`: the
matchup card's lineups and the parlay picker, the Schedule tab's lineup
disclosure, and the Teams tab. Each reads `useNflOpponentMap(nflSeasonYear,
week)` — note the *year*, derived as
`season.espnSeasonYear ?? season.espn_season_year ?? season.year`, never the
season id.

**A team's total is a projection until every starter in it is a result.**
`starterTotal` (`utils/lineupTotals.js`) sums the scoring starters and reports
`isProjected`, which stays true while *any* counted starter is still on a
projection — a mid-week mixture of settled Thursday actuals and pending Sunday
projections is not a result, and calling it one is the error a reader cannot
detect, since 118.4 looks identical either way. Rows with no figure at all are
skipped rather than counted as zero; the per-row dash is what shows the gap.
Every surface goes through `totalAsPoints`: the matchup card's sides, the
Schedule card's score line and the home hero. Rows the live overlay has touched
add the score so far beside this sum; see "The live week is one shared snapshot".

**On Schedule the imported score always wins.** The projected total renders
only where `games.team1Score`/`team2Score` is null, so the moment the sync
writes a real result the projection is gone rather than sitting beside it. An
upcoming fixture used to read "— vs —", which is the least useful thing a
schedule can say about a game nobody has played.

**Which lineup table a surface reads is decided by the week, not by
convenience.** `useLineupsForWeek` owns that choice — `useWeekPlayerStats` for a
week that is over (who actually started, with what they actually scored),
`useCurrentLineups` for the week in progress — and both the Schedule card's
score line and the lineup disclosure under it read it, so a card's total cannot
come from one table while its rows come from the other. The comparison is
against `useActualWeek()`, never the viewed week: navigating to week 3 in
November must still read week 3 as history.

**`actualWeek: null` means "not known yet", and nothing fetches.**
`useActualWeek()` answers `1` while the season is still loading, and a `1` is
indistinguishable from a real week 1 — the same trap as gating on
`isAuthenticated` before `isAuthLoading` clears. Collapsed to a number, every
historical week looks live for one render, fires the wrong query, and briefly
totals a finished week off the *current* roster. Callers pass `null` until
`useSeasonConfig()` has a `startDate`. Teams has no week navigation at all — it is
present-tense, keys on the actual week, and every figure on it is a projection
and is labelled as one. Getting this backwards is invisible on screen, because
the wrong table's names are all plausible; it is the mistake that had the
research panel naming 122 of 125 starters wrongly.

**`player_week_stats.stat_breakdown` is the single copy of the category data.**
The sync has always downloaded ESPN's raw per-category stat map alongside the
fantasy total and thrown it away; it is now stored as jsonb at the grain that
already exists. Derive touchdown counts from it with the helpers in
`services/db/espnMapping.js` — **never add a TD column**, which would be a
second copy to fall out of step.

- **`ESPN_STAT_IDS` are `'4'` / `'25'` / `'43'`,** verified arithmetically
  rather than copied from a community list: Gibbs' 2025 line reproduces his
  366.9 `appliedTotal` exactly under PPR, and Hurts' his 299.06.
- **Thrown is not scored.** `getScoredTouchdownCount` counts rushing and
  receiving only and is the one the TD parlay's question ("will this player
  score a touchdown") means; `getTouchdownCount` adds passing and answers a
  different question. A quarterback who throws four has scored none. They are
  two functions rather than a flag so a future auto-grader has to say which.
- **Both return `null`, not 0, without a breakdown.** Every row written before
  2026-09 has none, and 0 would report the whole of league history as having
  scored nothing — the same rule as the power ranking's components.
- **jsonb keys must not contain underscores or capitals.** `caseMap`'s
  `convertKeys` recurses into plain objects, so a key like `rush_td` would be
  rewritten in transit. ESPN's numeric-string ids round-trip untouched, which
  is why the raw map can be stored verbatim.

**`scored_td` is written by the sync's `parlayGrades` step,** through the pure
`services/parlayGrader.js` — the same decide/execute split as
`espnGameMapper.js`. It is JavaScript rather than a SQL RPC so that
`getScoredTouchdownCount` stays the single definition of "scored": a PL/pgSQL
grader would have to restate `ESPN_STAT_IDS` and the thrown-versus-scored rule,
and two definitions of a touchdown is how a quarterback ends up credited with
four. No migration was needed — the cron holds the service-role key, which
bypasses RLS exactly as every other step does, and the `is_admin()` policy
stays as the browser's manual-override path.

**Every uncertain case skips; only an explicit bye grades false without a stat
line.** A skipped pick stays NULL, reads as "Pending", and is retried on the
next run. That asymmetry is the whole design: a wrong `false` is invisible
(nobody audits "no TD" — it is the common outcome), while a pending pick is
conspicuous. So a *missing* `nfl_schedule` row skips where an explicit bye row
grades false, `stats_official <> true` skips, and a null `stat_breakdown`
skips. A quarterback who threw four grades **false**.

- **It grades every elapsed ungraded week, not just N-1.**
  `getUngradedMatchedPicks` selects `scored_td IS NULL` only, so re-runs are
  idempotent, a week that failed to grade catches up on its own, and a grade a
  human set by hand is never overwritten. `applyParlayGrades` repeats the
  `IS NULL` filter on the write so a second writer cannot win silently.
- **A dropped player is recovered, not guessed at.** `player_week_stats` only
  holds players ESPN reports on a roster for the week, and the fringe goal-line
  backs this parlay invites are exactly who gets dropped. This depends on a
  dropped player having no row: `findMissingStatLines` asks about a player with
  no row, not one with no breakdown. A targeted
  `kona_player_info` fetch (`services/espnPlayerInfoFetcher.js`) asks ESPN
  about just those ids, reusing `findStatBreakdown`'s predicates rather than
  restating them. It is league-scoped and therefore cookied — the opposite of
  `espnNflScheduleFetcher.js`. If it fails, those picks stay pending.
- **A free-text pick stays manual by construction** — there is no id to look a
  stat line up by. `getUngradedMatchedPicks` filters them out at the query.
- The dashboard is unchanged: `GradeCell`/`GradeMark`/`GradeBadge` already
  render true/false/ungraded, and an auto-versus-manual provenance marker would
  need a column nobody asked for.

### Players show their faces where they fit

Wherever the site lists a player it draws his ESPN headshot and his NFL
team's logo, when the row has room for them (JITS-47). There are two
components and one rule file. `ui/player-avatar.jsx` is the face in a
circle, `ui/nfl-team-logo.jsx` the logo, and `utils/playerImages.js` (pure,
tested) the URLs, the team spellings and the fallbacks.

- **Hotlinked from ESPN's CDN through its resize endpoint** (`combiner`):
  96px square headshots (~10 KB, where the full file is ~250 KB) and 64px
  logos, one size each so every surface shares the cache. They are not
  mirrored into `public/`: headshots cover every player ever rostered here,
  and the logos are trademarks the repo has no reason to carry. A sample of
  80 rostered ids, 2014 draftees included, all resolved. There is no CSP to
  update.
- **A missing image is never a broken image.** No ESPN id (a free-text
  parlay pick) or a CDN 404 falls back to the player's initials on the muted
  circle. An unknown team or a failed logo leaves the logo's box empty. A
  D/ST shows its team's logo, taking the team from its own ESPN id
  (-16000 minus the proTeamId) when the row carries none (`defenseTeam`).
- **Nothing shifts when an image loads.** Every image has a fixed width and
  height and is `loading="lazy"`. The avatar stays plain muted until its
  image arrives, because ESPN's headshots are transparent and initials left
  underneath would show through.
- **The team is the row's own.** `teamOf` prefers the row's `proTeamId`
  (the team he was on that week) over `players.team_abbreviation` (where he
  is now), so `getSeasonWeekSource` now reads `espn_player_id`, and a week's
  lineup shows that week's team. A trade or a week's moves has no team of
  its own on file, so those faces carry no team badge. Showing the current
  team there would be wrong for a 2021 trade.
- **Fits or it's omitted, by the list's own width.** `PlayerMark` is the
  image for the dense lineup rows (Schedule's lineup panel, the Teams cards,
  a matchup card's lineups). It uses container queries on the list (each
  list is `@container`), because the Schedule card's desktop columns are
  narrower than a phone. Under 19rem it draws nothing, from 19rem the 14px
  logo, from 20rem the headshot with a team badge. The thresholds come from
  measuring the live pages, and the docblock lists the widths. Roomier
  surfaces place the components directly:
  - the history week grid: a logo beside the name below `sm` (the grid's own
    breakpoint), and from `sm` a headshot plus the logo in the Team column;
  - the player page's 64px header;
  - the parlay picker, current pick, board and TD Parlay tab;
  - record-book trade lines and the week's moves.
- **The chat's data tables** have names but no ids, so `QueryData` looks up a
  `player` column's names (`players.getPlayersByNames`, `usePlayersByName`,
  `qk.players.byNames`). It draws a face only for a name exactly one player
  has (`uniqueByName`): two Josh Allens get none, never the wrong one.
- **Decorative to a screen reader.** The name is always beside the image.
  `NflTeamLogo label` names the team where the logo stands in for it.

### A player opens his page

Every player name on the site opens one page: his weeks in this league, how he
ranked in each, his career against every other player at his position, who has
had him and every move he was part of. `src/components/players/` is the shell
and its sections, `utils/playerProfile/` the pure half (tested), and
`services/db/playerProfiles.js` + `hooks/queries/usePlayerProfile.js` the read.

- **One surface, one URL param.** `?player=<players.id>`, on whatever tab is
  open, is the whole state (`PlayerDetailContext`, `playerDetailLink.js`).
  Opening *pushes* a history entry and keeps every other param
  (`?view=statistics` survives), so the phone's back button closes the page, a
  refresh keeps it open and a link to a player can be shared. Closing removes
  the param and nothing else. From `md` it is a centred dialog; below `md` a
  full-screen page with a back arrow. Both are one Radix dialog chosen by
  `useIsMobile()`, the sanctioned case: structurally different presentations,
  with focus trapping, Escape and the scroll lock from Radix in both.
- **`PlayerLink` is the one way a name becomes a target**, the player's
  `TeamLink`. It takes `playerId` or, where a surface knows only ESPN's id (a
  trade line, a chat table, a snapshot lineup), `espnPlayerId`, which
  `usePlayerByEspnId` resolves before the param is written. Without an id or
  outside the provider it is a plain span. **Never inside a `<button>`**: a
  pick'em side or bracket slot is a press that already means something, and a
  button cannot nest there, so those surfaces keep the plain name.
  `PlayerPicker` is a picker, not a surface, and keeps its own.
- **Everyone may open it**, signed out included: the player tables are
  public-read. Every franchise and owner on the page goes through
  `getMaskedFranchiseName` / `TeamLink`, so a viewer who sees masked names
  elsewhere sees them here. The player's own name and figures are never masked.
- **The league arithmetic is two views**
  (`20261107120000_player_profile_views.sql`), because it needs the whole
  league's 22,000 `player_week_stats` rows and a page should cost one player's
  hundred. `v_player_week_lines` is one row per `player_week_stats` row with
  the year, the franchise that held him, his overall and positional rank that
  week, and his team's game and result. `v_player_careers` is one row per
  player ever rostered, read from the first, so a week means the same thing in
  both. `supabase/tests/database/player_profile_views.test.sql` holds them.
- **Ranks are among appeared rows only.** `appeared` is
  `utils/franchiseWeeks.js::appeared`, restated in the view, and the two must
  change together: a result, and a non-zero one or a stat line behind it. A
  settled week stores 0 for everybody rostered, the man on IR included, and
  ranking those would rank an injury and push every real zero down the board.
  A row that did not appear has NULL for all four rank columns and takes nobody's
  slot. Averages, best and worst, the trends and the career all count appeared
  weeks only.
- **Unknown is NULL, never 0**, the power ranking's rule again: a week with no
  game row has no result, a season with no appeared week has no points per
  game, a row with no breakdown has no stat line.
- **The OG Jits ranking is career points per game over games appeared,
  within position, at five games or more** (`rankCareers`, `MIN_GAMES` in
  `usePlayerProfile.js`). Competition ranking (1, 2, 2, 4). Under the floor a
  player shows his figure and "Not yet ranked · 3 of 5 games": one big week is
  not a career, and without a floor the board's top would be one-game backups.
- **The stat catalog labels only ids that were checked against real rows**
  (`utils/playerProfile/statCatalog.js`: Myers' made field goals sum his three
  distance ids, and so on). Any other id is not shown, never "Unknown stat".
  Ratios are computed from the season's sums, never averaged per week. TDs go
  through `getScoredTouchdownCount`, the TD parlay's definition. **No scoring
  settings are stored anywhere**, so there is no "points from rushing": the page
  shows ESPN's raw categories beside the fantasy total, and inventing a split
  would be a guess dressed as a figure.
- **`players.percent_owned` and `percent_started` are 0 on every row and are
  never shown.** They are ESPN's league-wide figures and read 0 for all 749
  rows (measured 2026-11-05). League start % is computed: weeks started over
  weeks rostered here.
- **The chunk waits for the first open.** `PlayerDetailMount` renders the lazy
  `PlayerDetail` only once a player has been opened in the session, and keeps it
  mounted after the first close so the exit animation runs. Rendering it on
  every page downloaded the page and its charts on every first load; the charts
  are a lazy chunk of their own beneath it.
- **A preview cannot show the page until the migration is applied.** A
  preview reads production, where the views do not exist before the merge.
  Every line on the page comes from `v_player_week_lines`, so there the whole
  page is its error card ("Couldn't load this player", measured against
  production on 2026-11-05), not just the ranks. Only `v_player_careers`
  degrades on its own: the rank tile reads "League ranks unavailable" and the
  OG Jits standing says so. To check the page before merging, run
  `deploy-migrations.yml` by hand against the branch (see "Migrations deploy on
  merge"), never the MCP. Production is safe either way, because the site
  deploy waits for the migrations run.
- **The page opens on All seasons.** His whole time in the league is the
  page; one season is a narrowing of it, picked in the season bar. The tiles
  and the OG Jits standing are always the career; the log, totals, charts,
  trends, best and worst, ownership and moves follow the picker.
- **Every week or year the page prints opens that game's box score.** The
  game log's week, a best or worst game's "2026 · Wk 3" and a move's week are
  `BoxScoreButton`s where that week's game was scored
  (`sectionFormat.js::lineBoxScore`, his team first, names masked for the
  viewer); a bye, a week with no game or an unscored game stays plain text,
  so a button always has something to open. `PlayerDetailBody` holds the one
  `MatchupBoxScoreSheet`, which opens over the page: both are Radix dialogs
  on one layer stack, so the sheet stacks on top and the page stays open
  beneath it. The week line carries `game.gameId` for the sheet's key.
- **The box score is covered through `LineupPanel`.** `MatchupBoxScoreSheet`
  renders Schedule's `TeamLineup`, so its names link with no change of its own.
  The page opens over an open sheet the same way, and a box score opened from
  the page can open another player from its lineups, replacing the param.
- `e2e/player-detail.spec.js` opens a Schedule lineup name at both widths
  against `e2e/fixtures/liveWeek.js`, which answers `players`, `rosters` and the
  two views by their filters; the smoke list opens an id nobody has.

### No analytics subsystem
The `ffAnalytics` pipeline (R scripts, `services/ffAnalytics*`, `api/`,
`server.js`, `useAnalyticsData`) was **deleted on 2026-08-06**, along with the
`weekly_player_stats` and `team_analytics_summary` tables. Do not reintroduce
references to it. `PowerRankingCalculator` takes no `analyticsService`.

### Mobile is not a separate app

There used to be two applications here, picked by sniffing the user agent: a
desktop shell and a phone shell that was missing the playoffs tab, the history
tab and the standings drawer entirely, and that never received `isAdmin`, so no
admin control could render on a phone. Every new feature started at 0% mobile
coverage by construction. That fork is deleted. These rules are what keep it
deleted.

**Never create a `Mobile*` twin of a feature.** A phone-specific copy drifts
from the desktop one immediately — that is not a prediction, it is what
happened. Make the component responsive.

**Prefer CSS breakpoints to JS branching.** `useIsMobile()`
(`src/hooks/use-mobile.jsx`, matchMedia at 768px) is the *only* sanctioned
render-branching hook, and it is for cases where the two presentations are
structurally different components — a popover versus a bottom sheet — not two
skins of one tree. Anything that is one tree uses `sm:`/`md:`, which costs no
render and cannot flash the wrong layout on first paint.

**768px (`md`) is the structural boundary, everywhere.** Table vs card stack,
popover vs sheet, tab bar vs header nav. Two "mobile" widths used to coexist —
`useIsMobile()`/`useMobileAxis()` at 768 and every responsive class at 640 — so
a landscape phone at 700px got one component's mobile behaviour and another's
desktop behaviour at the same time. `sm:` remains fine for cosmetic shifts:
padding, wrapping, a grid gaining a column.

**Navigation is a bottom tab bar below `lg`, labelled header items above it.**
There is no icon-only tier at any width — the one that covered
640-1535px delivered labels through the `title` attribute, which is delayed on
a desktop and does not exist on touch. **Render `MobileTabBar` at the app root,
never inside the header:** the header has `backdrop-blur`, and `backdrop-filter`
(like `transform`) makes an element the containing block for `position: fixed`
descendants, which pins the bar directly under the header. Pages must keep the
bottom padding that clears it.

**The phone tab bar is five slots and never scrolls** (since 2026-10-23):
the tabs whose definition carries `tabBarSlot` — Home, Statistics, Pick'ems,
History, in slot order — and **Menu**, a vaul drawer (`navigation/TabBarMenu.jsx`)
that slides up with every other tab the viewer may open, then the account:
the profile card (a link to `/profile`, the viewer's own, for an approved
member), Settings with the
pending-approval count, the newsletter (approved members) and **Log out, which
asks first** in an `AlertDialog`. It used to hold every destination in a strip
that scrolled sideways, and the tabs past the edge went unfound however it was
signposted.

- **A slot is the tab's, not the next one's.** A tab the viewer may not open
  leaves its slot empty — a visitor sees Home, Statistics and Menu — rather
  than one being pulled up from the menu, so a tab is always where it was.
- **Below `lg` the header keeps the bell and nothing else of the account.**
  The cog, the newsletter icon and the avatar are `lg`-only; a signed-out
  viewer's Login stays in the header at every width and is never in the menu.
- **Menu speaks for what is inside it.** It is lit when the open tab lives in
  the menu (or Settings), and its badge is the sum of the menu tabs' counts and
  the pending approvals; a tab's dot becomes a dot on Menu.
- **The confirmation opens as the drawer closes.** vaul dedupes to our
  `@radix-ui/react-dialog`, so the two share Radix's layer stack and the body's
  pointer-events lock is counted across them. A second copy of the package
  would make the order matter, and Cancel could leave the page unclickable.
- `navigation/__tests__/MobileTabBar.test.jsx` holds all of this.

**The header nav hides its scrollbar, so it says when it is scrolled.** A
scroller with no scrollbar is indistinguishable from content that ends, and the
last visible tab reads as the last tab — which is how a phone user never found
Takes in the old scrolling tab bar. `NavScrollChevron` is a chevron chip over a short fade at whichever edge
still has tabs behind it, driven by `useScrollEdges`
(`src/hooks/use-scroll-edges.js`): measured from `scrollWidth`/`scrollLeft`,
never assumed, so nothing renders when the tabs fit and each side disappears as
it is exhausted. It is a button because a compact laptop window has a mouse and
no horizontal wheel, and it is `aria-hidden` with `tabIndex={-1}` because every
destination is already a link and a browser scrolls a focused one into view by
itself. jsdom measures every box as zero, so a test of this stubs the metrics
(`navigation/__tests__/NavScrollIndicators.test.jsx`) or asserts nothing.

**Pages use `PageContainer`.** Not a hand-written `container mx-auto px-4
sm:px-6 lg:px-8`; that string had already drifted across the four places it
was pasted.

**Tables wider than about four columns use `ResponsiveDataTable`**
(`ui/responsive-table.jsx`). Columns declare a `priority` and the component
renders a real table at `md:`+ and a card stack below it, from one set of
column definitions. Do not solve a wide table by scrolling it sideways with
nothing held in place: the reader loses their row the moment the first column
leaves the viewport.

**A table read down the list takes `scroll` instead of cards.** Vertical space
is for the overview, as many teams as a screen holds, and horizontal space is for
the details. A card apiece put 1.3 teams on an iPhone SE, so the Power Rankings
and the standings drawer pass `scroll={{ label, order, tone, isViewer }}` and get
one 40px row per team, with the leading column pinned, the way the home page's
tables already read. A column's `scroll` key holds what it gives up for the
narrower row (`width`, a shorter `header`, a one-line `cell`), and `pin`, `fluid`,
`shown` and `only` place it.

- **Widths are rem numbers, and the table's width is worked out from them,** so
  there is no sum to keep by hand. `fluid` is the name column: whatever the phone
  has left after the `pin` and `shown` columns and `CHEVRON_GUTTER`, so the
  default view lands on those columns at any width.
- **Row tones are `ROW_TONE`, not the wide table's `rowClassName`.** Those tints
  are translucent, and the pinned cell inherits its row's background.
- **A cell in this layout is one line.** `whitespace-nowrap` is on the `<td>`; give
  a column that wraps on the wide table a `scroll.cell` that truncates.
- **Tests choose a layout.** jsdom shows both tables, so scope to
  `[data-layout="wide"]` or `[data-layout="scroll"]`. Anything measuring the wide
  table does the same, or it reads the phone's.
- **`ScrollTable`'s viewport has to stay `relative`.** An `sr-only` span is
  absolutely positioned, and without it one in a column past the edge widens the
  page, not the scroller: the streak chips' did, by 311px.

**To sort one, give columns a `sortValue` and pass `sort` / `onSortChange`**:
headers cycle default → descending → ascending with `aria-sort`, and the card
stack gets a compact control, since it has no headers. The caller owns the state
and sorts with `sortRows` (`src/utils/tableSort.js`). Default is `null`, the rows
as they arrived. On History → Franchises the rank is the franchise's place on the
default board and stays with it, so sorting never renumbers.

**Charts use `ChartContainer` and `useMobileAxis()`** (`ui/chart.jsx`). Never
an inline pixel height — 520px is 139% of an iPhone SE viewport, and an inline
style cannot be overridden by a breakpoint. `useMobileAxis()` returns
*overrides*, empty on desktop, so spread it **after** your own axis props.
Its main job is replacing `interval={0}`, which forces every tick to render
and smears fourteen angled team names together at 375px.

**Touch sizing lives on the `ui/` primitives, behind `pointer-coarse:`.**
Never as a blanket rule in a stylesheet: `button { min-height: 44px }` in
globals.css inflated icon buttons, chips and table controls equally, no
component could opt out, and it was a large part of why the app felt zoomed in.

**Content that is legitimately wide scrolls in its own container**, via
`ui/scroll-hint.jsx`, which also shows a hint — but only when the content
actually overflows. Never `justify-center` on a scrolling flex container:
centring an overflowing line pushes its start to a negative scroll offset that
cannot be reached, which is how round 1 of the playoff bracket became
unviewable.

**Sizes that must fit the screen use `dvh`, not `vh`.** On iOS Safari `100vh`
is the *expanded* viewport, so a `vh`-sized panel runs under the address bar
and its last row is unreachable.

**The phone keyboard and the bottom bars** (`src/utils/keyboardViewport.js`,
installed once from `src/main.jsx`). iOS pins `position: fixed` and `sticky`
bars to a bottom edge the keyboard sits on or over, so the tab bar, the
pick'ems submit bar and the chat launcher showed through and around the
keyboard, and since iOS 26 WebKit can leave the viewport panned after the
keyboard goes (WebKit 300523, Apple FB19889436), drawing those bars part-way
up the screen until something scrolls.

- **A bottom bar takes `keyboard:invisible`.** The `keyboard:` variant
  (globals.css) applies while `<html data-keyboard="open">`, which the guard
  sets from focus, not from measuring, on a touch screen below `lg`.
  `invisible`, not `hidden`, so a sticky bar keeps its room and nothing under
  the field moves. A new bar pinned to the bottom adds the class.
- **After the keyboard goes, a viewport left panned is nudged** with a
  one-pixel scroll and back, only when it measurably is and the reader has not
  pinch-zoomed.
- **Blur a field before removing it** (`dismissKeyboard()`). iOS leaves its
  keyboard's accessory bar on screen when the focused field is unmounted
  rather than blurred: the chat's `close()` and the parlay picker's save and
  cancel do this. A sheet or panel that can close with a field focused does
  the same.

**Never put a `transform` on `<body>` or the app root**, and never set
`touch-action: none` on `<body>`. A transformed element becomes the containing
block for every `position: fixed` descendant; `touch-action: none` on an
ancestor cannot be re-enabled by a descendant's `pan-y`. Those two lines
produced most of the original bug reports.

`scripts/check-mobile-conventions.sh` enforces the mechanical half of this in
CI, and each rule names the bug it prevents.

### Styling: one stylesheet, one theme

`globals.css` is the whole stylesheet: the Tailwind v4 `@theme`, the palette,
the status-colour remap, and a shrinking set of legacy utilities. There is
**no `tailwind.config.js`** — Tailwind v4 reads the theme from CSS — and there
is no second stylesheet. `styles/fantasy-utilities.css` was deleted in the
design overhaul: all 49 of its `.ff-*` classes were unreferenced, and its
first 300 lines were unscoped element selectors (`button:active`,
`button[class*="bg-blue"]`, `input[type=checkbox]`, and an `a:not(...)` rule
that coloured every link `--primary`) fighting the `ui/` primitives. That link
rule was overriding the nav's own colours, so every inactive tab in the bottom
bar rendered as though it were active.

### The look

Black first. The field is a near-black neutral (`oklch(0.145 0.004 265)`) and
every surface above it is a step of *perceptual lightness*, not a different
hue: page → card → popover, each step about what a 3% white overlay would
give. Small steps, because on black small steps read clearly and large ones
look like unrelated panels. The app used to sit on a blue-slate with slate
cards, which is the default dashboard look and the reason it read as "a
dashboard" rather than as this league's.

**The palette is oklch, and that is load-bearing.** Its L is perceptual
lightness, so accents declared at the same L and C genuinely look like one
family whatever their hue — where equal-L HSL yellows blaze and blues sink.
Every accent is L 0.72; the chart and team wheels are that same lightness
swept around the hue circle. Declaring a new colour means picking a hue at
that lightness, not eyeballing a hex.

**Colour cascades from one hue.** The brand is orange at 45°, and the
secondary pole is its complement at 240°. Warm means *yours* and *act* — the
viewer's own row, the primary button, the selected week. Cool means *told*.
Success and danger sit either side.

**Colour on a number means the number has a direction.** A gain, a loss, a
deviation from an expectation. A total is just a total: "111 games played" in
the info blue and "132.2 points per game" in the success green said those
figures were *informational* and *good*, which is neither true nor useful, and
it spent the palette's meaning so that it read as nothing where it genuinely
applied. Accent tints the icon; the figure stays `text-foreground`.

**Surfaces are lit, not outlined.** Every card, filled button and table
container carries `shadow-[0_1px_2px_rgb(0_0_0/0.4),inset_0_1px_0_rgb(255_255_255/0.035)]`
— a near-black drop shadow (a grey one on black is a smudge) and a one-pixel
highlight along the top edge. That inset line is most of why a surface reads
as an object rather than a rectangle drawn on the page.

**Hairlines are suggestions.** `--border` is about a 7% white overlay. On a
near-black ground a full-strength rule between every table row draws harder
than the values it separates, and the eye ends up reading the grid.

**One thing per view is big.** Hierarchy comes from a single element being
larger — the power rating, the score, the stat figure — not from six things
being bold. Large type is set tight (`tracking-[-0.01em]`).

**Headings are sentence case, in the foreground colour, on one scale.** Page
title (`PageHeader`, 26/32px display) → section (`ui/section-heading.jsx`,
18/20px semibold with a rule under it) → card (`CardTitle` or an `h3`, 16px or
more) → group label ("Starters", "Bench", 14px semibold) → field and column
labels ("Record", "PF", table headers, 12–13px medium, muted). Every label used
to be 10-11px uppercase grey with `tracking-[0.06em]`. It passed contrast on
paper (about 7:1) and still could not be read on black: at that size the
letterforms are too small to take in at a glance, all-caps strips the word
shapes that help, and a section heading looked exactly like the card labels
under it. Uppercase is for chips and badges now ("YOU", "proj", "BYE", grade
marks) — never for something that titles a block.

**Restraint with identity colour.** A team's hue appears at full strength in
charts, where hue *is* the data. In tables it is a low tint and a faint ring
with neutral initials — fourteen full-strength chips turn a table into a paint
chart.

**The app is dark-only, by design.** `src/contexts/DarkModeContext.jsx` states
that in about forty lines; it used to be 251, most of them a light-mode
implementation commented out behind `DISABLED_LIGHT_MODE` markers. The `dark`
class stays on `<html>` because the status remap and any residual `dark:`
variant compile against it. The `:root` palette is a fallback so tokens always
resolve — not a designed second theme. Adding light mode is new work, not a
flag to flip.

This was four layers as recently as this refactor, and the reason is worth
knowing: `globals.css` had a bare `@import "tailwindcss"` and no `@config`, so
the config was never loaded and **every semantic token generated no CSS at
all** — `bg-card`, `text-muted-foreground`, the `xs` breakpoint, the ff-*
ramps, every `animate-*`. Nothing failed. It type-checked, tested and built
clean while rendering unstyled in a thousand small places, and
`styles/dark-mode.css` grew to 1,128 lines and 72 `!important`s compensating
for it. `scripts/check-css-tokens.js` asserts the theme layer reaches the built
CSS so that cannot recur silently.

Consequences for writing components:

- **Use semantic tokens** — `bg-card`, `bg-muted`, `text-foreground`,
  `text-muted-foreground`, `border-border` — not `bg-white` or `text-gray-600`.
- **Status is `success` / `warning` / `info` / `destructive`**, as real tokens:
  `bg-success/15 text-success`, `<Badge variant="warning">`. Prefer these over
  `bg-green-50 text-green-700`. The `.dark` remap block at the end of
  globals.css still rewrites those light tints and is **still load-bearing** —
  about 320 usages across ~30 feature components depend on it. Migrate a file's
  tints to tokens when you touch it; the block can be deleted when that count
  reaches zero, and not before.
- **Never add a `!important` colour override.** If a colour is not applying,
  the token is missing or an inline style is winning; fix that.
- **A team's colour comes from `src/utils/teamColors.js`**, keyed on
  `franchise_id` (owner name as fallback — team names change between seasons,
  owners do not). One franchise is one colour in every table, chart, avatar and
  bracket slot. Never colour a team by its index in an array: that is why the
  same team used to be a different colour on every chart.
- **`@theme inline` does not emit custom properties.** It inlines a token's
  value into each utility, which is right for `bg-card` and wrong for anything
  JavaScript reads — recharts takes a colour string, so `var(--color-chart-1)`
  would resolve to nothing. Chart and team hues are declared as HSL triplets in
  `:root` and referenced from `@theme`, giving both a utility and a live
  custom property.
- **A class name built at runtime is a class that does not exist.** Tailwind
  scans source text, so `bg-${color}-50` and `bg-team-${slot}` generate no CSS.
  Either use literal class names, or name the full set in `@source inline(...)`
  as the team and chart utilities do. StatisticsPanel shipped interpolated
  cards for months that only looked styled because the dark remap happened to
  catch the same selectors.

### The shared vocabulary

Before writing a header, a number, a stat tile or an empty state, use these —
each replaced four or five hand-rolled variants:

- `layout/PageHeader.jsx` — the one page header. Every tab uses it.
- `ui/section-heading.jsx` — the heading of a block of cards under the page
  title, with an optional icon and a count or control at the right. Its
  docblock carries the whole heading scale.
- `utils/format.js` + `ui/number-text.jsx` — one precision policy (points and
  percentages to one decimal, missing values as an em dash, never `0`) and one
  numeric face. **A score or margin that is itself the fact being compared is
  `formatScore`, to the hundredth** — the record book and head-to-head detail.
  ESPN scores in hundredths (a passing yard is 0.04; `games` and
  `player_week_stats` store `numeric(10,2)`), and the league's narrowest
  margin, 0.04, printed as "0.0" at one decimal. Use `.tabular`, never `font-mono`: Inter has tabular figures,
  and a system mono at 14px mismatches its x-height.
- `ui/team-identity.jsx` — a team's chip, name, owner, record.
- `ui/rank-badge.jsx`, `ui/streak-chip.jsx`, `ui/stat-card.jsx`,
  `ui/empty-state.jsx`.
- `ui/skeleton.jsx` — `Skeleton` (one bar), `SkeletonTable`, `SkeletonCards`.
  **Loading is a skeleton, never `return null`** (which renders a blank tab)
  and never a bare spinner. This was documented here for months before the
  file existed (it arrived with the home page, 2026-10); a route-level
  fallback is still `RouteLoading`, because a chunk load does not know the
  shape of what is coming.
- `utils/errorBoundary.jsx` takes an optional `fallback={({ error,
  resetError }) => node}`. Without it the boundary renders the full-screen
  card; with it, a region fails on its own. One boundary class — never a
  second `WidgetErrorBoundary`.
- `utils/positionColors.js` — lineup-slot chips, shared by Schedule and Teams.
- `ui/opponent-chip.jsx` — a player's NFL opponent ("vs BUF" / "@ KC" / "BYE"),
  over `utils/nflOpponent.js`. **It renders nothing when the calendar has no
  entry**, and callers give the column a fixed-width wrapper rather than asking
  for a placeholder — see the bye-versus-unknown rule under "The NFL schedule
  is team-perspective".
- `ui/player-avatar.jsx` + `ui/nfl-team-logo.jsx` — a player's headshot and an
  NFL team's logo, and `PlayerMark`, the image a dense player row can afford.
  See "Players show their faces where they fit".
- `ui/player-points.jsx` — a player's points for a week, or a team's total. An
  actual is bare; a projection is **labelled "proj"**, not merely dimmed,
  because a guess and a result are different claims and a shade cannot carry
  that. Missing is the em dash, unlabelled. `display` sets it in the scoreboard
  face for the one place it stands in for a matchup score. `live` is the third
  claim, a real figure still moving, and `LiveSideNote` is what a side has left.
- `ui/live-dot.jsx` — the status dot beside anything live: pulsing with a game on,
  steady without one.
- `utils/lineupTotals.js` — `starterTotal(rows)` → `{ total, isProjected }`,
  and `totalAsPoints` to hand that pair to `PlayerPoints`. See "A team's total
  is a projection until every starter in it is a result" below.

Typography: `font-display` (Barlow Condensed) is the scoreboard voice — page
titles, scores, hero numbers, nothing else. Inter carries the interface.

### Verifying a visual change

`npm run test:e2e` loads every route at 375x667 and 1280x800 and asserts the
page does not scroll horizontally. That single assertion would have caught most
of the mobile backlog — including a 632px Pick'Ems row whose second team button
was off-screen and unclickable, so nobody could pick team 2 on a phone.

It is only meaningful because the root `overflow-x: hidden` is gone. Do not
reintroduce it: it hid every one of those bugs from measurement and from the
reader alike.

`e2e/live-overlay.spec.js` holds the three claims a score can make (projected,
live, final) on Schedule's card and the home hero, at both widths. Real data would
make it a function of the calendar, so `e2e/fixtures/liveWeek.js` freezes the clock
on a made-up league and answers every Supabase call itself. An unknown read comes
back empty and an unknown write is refused, so it cannot reach the real database.

For a change to shared CSS, `scripts/capture-screens.mjs` shoots every tab at
375/768/1280 into a directory. Capture, change, capture again, `cmp` the two.
That is how the dark-mode consolidation was verified.

### Tests and CI
Tests are tracked (the blanket `**/__tests__/` ignore is gone) and live beside
their subject. Components that consume `ViewerContext`, `ViewedWeekProvider` or
TanStack Query must be rendered through `src/test/renderWithProviders.jsx`, not
bare `render`. CI (`.github/workflows/ci.yml`) gates type-check, tests and
build, the CSS token check, the mobile-convention greps, and a Playwright
smoke job. Its `migrations` job replays every migration into a throwaway
Postgres and then runs the pgTAP tests in `supabase/tests/` against it — the
place for anything the vitest suite's fake client cannot see: constraints,
triggers, and which role a function runs as. They need Docker to run locally
(`supabase start`, then `supabase test db`). Lint is advisory repo-wide until its pre-existing backlog is cleared
(6 errors and 258 warnings as of the ESLint 9 migration; the "~800" this file
used to claim predates the refactor and was never re-counted), **except** in
`src/components/ui/**` and `src/components/layout/**`, where `rules-of-hooks`,
`exhaustive-deps` and `no-unused-vars` are errors — those files are the
foundation everything else is built on, they are new, and a hook-ordering
mistake in one breaks every consumer at once.

**ESLint is flat config (`eslint.config.js`), on 9 and not 10.**
`eslint-plugin-react` peers on `^9.7` at its current release, so 10 would mean
giving up the react rules. `--ext` no longer exists as a CLI flag — the
`files: ['**/*.{js,jsx}']` key is what makes `.jsx` get linted, and dropping it
silently narrows the run to `.js` while still exiting clean. The strict
`ui/`/`layout/` block is the second config object; flat config has no
`overrides`, and order decides precedence, so it must stay last.
`eslint-plugin-react-hooks` 7 ships sixteen rules in `recommended` — the two
classic ones plus fourteen React Compiler rules. Only the classic two are
enabled; turning on the rest is a decision about how this code should be
written, not a config migration.

Two things jsdom cannot do, so do not write tests that pretend otherwise:
it has **no layout engine**, so assigning `window.innerWidth` re-evaluates no
media query and a "375px viewport" test asserts nothing (six such files existed
and passed at every width, including widths where the page was broken); and it
applies **no CSS**, so `ResponsiveDataTable`'s two branches are both visible to
Testing Library even though exactly one is `display: none` in a browser —
scope those assertions with `within(screen.getByRole('table'))`. Real viewport
coverage is `npm run test:e2e`.

## Data Models

### Key Entities
- **Season**: Contains teams, schedule, weeks with league configuration
- **Team**: Team data with calculated statistics (wins, losses, points, etc.) and ESPN roster integration
- **Game**: Individual matchups with scores and completion status
- **Week**: Container for games within a specific week
- **Player**: Detailed player data with projected/actual points, injury status, ownership

### Configuration
Ranking algorithm weights and thresholds are defined in `types/index.js`:
- `POWER_RANKING_WEIGHTS` — the nine component weights, which **must sum to 1**
  (a test asserts it). This is the single definition: the calculator imports it
  and so does the UI, via `POWER_RANKING_COMPONENT_META` for labels and
  descriptions. Never hardcode a weight or a component label anywhere else.
- Game thresholds (blowout margins, quality win/loss criteria)

## Integration Context

This fantasy football module integrates with:
- **Supabase**: Database persistence with RLS (Row Level Security)
- **ESPN API**: Schedule and roster data fetching
- **Authentication**: Uses `useAuth` context for user management
- **React Router**: Navigation
- **UI components**: From `src/components/ui/` (button, card, tabs, badge) using shadcn/ui
- **Tailwind CSS v4**: theme in `globals.css`; there is no `tailwind.config.js`

### Magic-link sign-in

The login popover offers **"Email me a login link"** beneath the password
form. `AuthContext.signInWithMagicLink` calls `supabase.auth.signInWithOtp`;
the emailed link carries the session in its `#` fragment and
`detectSessionInUrl` in `services/db/client.js` consumes it. No server, no
route, no migration. Rules that are load-bearing:

- **The flow is implicit, not PKCE, and the comment in `client.js` says why.**
  A magic link is requested in one browser and opened in another — Safari
  asks, Gmail's in-app browser opens — and PKCE's code verifier lives only in
  the first. Setting `flowType: 'pkce'` would make the common case fail.
- **`shouldCreateUser: false`.** The league is a fixed set of people, so an
  unknown address is a typo or a stranger. Supabase answers `otp_disabled`
  ("Signups not allowed for otp") and `describeMagicLinkError` turns it into
  "No account uses that email".
- **A failed link is reported, not swallowed.** An expired or reused link lands
  on `#error_code=otp_expired&error_description=…`; supabase-js parses that
  during `initialize()` but `getSession()` discards the result. `readAuthLinkError`
  reads the fragment at mount into `authLinkError`, the provider strips the
  fragment, and `LoginDropdown` opens on the magic-link face with the reason
  showing so the remedy is the form in front of them.
- **Nothing here touches the provider's `loading` flag.** `App.jsx` swaps the
  whole tree for a spinner while it is true, which would unmount the popover
  mid-request. The popover carries its own busy state.
- `emailRedirectTo` is the page the link was requested from. `serve -s` falls
  every path back to `index.html`, and the fragment is parsed at client init,
  before React Router's `/:tab` validation runs.
- **Every panel that follows an email send shows `EmailSentNote`** (spam
  folder, rate limits, wait a minute) — the login link, the password reset,
  and sign-up when a confirmation went out. `signUp` reports `emailSent` so
  the sign-up panel can tell a confirmation from an immediate session; a
  member with no email coming should not be sent to their spam folder. The
  three senders map the mailer's rate-limit error through
  `describeEmailRateLimit` to the same advice.

**The Supabase dashboard has to agree**, one-time, in project
`kvcnijyyfylxfarrlxkv`:

- **Authentication → URL Configuration.** Site URL = the production origin.
  Redirect URLs must include the production origin as `https://<host>/**`
  and `http://localhost:3000/**` for dev. A redirect not on this list is
  silently replaced with the Site URL, and a wrong Site URL fails outright.
- **Authentication → Email Templates → Magic Link.** Keep the default
  `{{ .ConfirmationURL }}`. Switching to `{{ .Token }}` turns this into a
  six-digit-code flow, which needs a code field the UI does not have.
- **Custom SMTP is not set up (as of 2026-09-02) and should be before the
  league leans on this.** Supabase's built-in mailer is rate-limited to a
  handful of emails per hour project-wide and is meant for development; once
  a few members request links in the same hour, sends are refused and the
  popover shows the rate-limit message. To fix: Authentication → Settings →
  SMTP Settings → enable, enter the host, port, user and password from a
  provider (Resend and Postmark both have free tiers), set the sender address
  on a domain you control, then raise Authentication → Rate Limits → "Rate
  limit for sending emails" above the built-in cap. Password-reset email goes
  through the same path and gains the same headroom.

### Push notifications go to the Home Screen app

Most of the league opens the site on an iPhone, and iOS (16.4+) delivers Web
Push only to a site added to the Home Screen and opened from that icon — a
Safari tab has no `PushManager`. So the feature is three halves:

- **The app.** `public/manifest.webmanifest` (`display: standalone`, icons
  `icon-192.png` / `icon-512.png`) is what makes the Home Screen icon open as
  an app; a shortcut added before it existed opens Safari and has to be
  re-added. `public/sw.js` handles `push` and `notificationclick` and has
  **no `fetch` handler and no cache, on purpose**: the bundle deploys several
  times a week and a caching worker would pin members to a stale build.
  `registerServiceWorker()` runs once from `src/main.jsx`.
- **The opt-in.** Settings → Profile → Notifications (`NotificationsCard`)
  renders `resolvePushState` (`src/utils/pushNotifications.js`): *install*
  (an iPhone outside the app — add to Home Screen, sign in), *denied* (only
  iOS Settings can undo it), *off*, *on*. Permission is requested on the tap,
  because iOS refuses a prompt that does not follow one. Topics are **per
  device**. Approved members only — the topics are about pick'ems.
  **Magic links cannot sign the app in**: iOS opens email links in Safari,
  whose storage the Home Screen app does not share, so the card tells members
  to use their password there.
- **The sender.** `push_subscriptions` (`20261002120000_push_notifications.sql`)
  is written only through `save_push_subscription()` — SECURITY DEFINER
  because `endpoint` is unique and a phone that signs in as somebody else must
  *move* the row — and read/deleted own-row by members, all rows by the
  service role. pg_cron dispatches `.github/workflows/notify-pickems.yml`
  (jobs `notify-pickems-open`, Tuesday 14:00 UTC; `notify-pickems-closing`,
  Thursday 21:30 UTC; `notify-pickems-deadline`, three hours before any
  deadline) through `private.dispatch_github_workflow`, and
  `scripts/send-notifications.js` sends with `web-push`.

**Live since 2026-10-02** (#115): the migration is applied (by hand through
the Supabase MCP, before "Migrations deploy on merge"), the pg_cron jobs
`notify-pickems-open` / `notify-pickems-closing` are active, and test pushes
from the workflow were delivered to two members' iPhones. The first scheduled
send is the Tuesday after.

Rules that are load-bearing:

- **The planner decides what is due, not the slot.** `planPickemNotifications`
  (`services/notificationPlanner.js`, pure) reads the pick'em week whose
  window contains *now*: "open" while the window is open, "closing" inside
  `CLOSING_LEAD_HOURS` (6) of the deadline to members with no
  `pick_em_submissions` row, and never "open" once "closing" is due. A slot
  with nothing due sends nothing. A deadline can fall on any day (see "The
  pick'em deadline follows the NFL calendar"), so `notify-pickems-deadline`
  asks every 15 minutes whether one is three hours away and starts the workflow
  only then. The Thursday slot stays because it is also the retry for winner
  notifications, including in playoff weeks with no pick'em row. On a normal
  week both fire and `notification_log` sends the reminder once.
- **Claim, then send.** `notification_log` is unique on (kind, season, week)
  and the script inserts its row *before* sending, so a re-run, a manual press
  and a race all send once. The row then records delivered / failed / removed.
- **404 and 410 delete the device** (`isGoneStatus`); every other failure
  leaves it. A browser subscription with no stored row reads as *off*, and
  turning on again re-saves the same subscription.
- **The VAPID key pair is split across two places.** The public key is in
  `src/utils/pushNotifications.js` (public by design, overridable with
  `VITE_VAPID_PUBLIC_KEY`); the private key is the `VAPID_PRIVATE_KEY`
  Actions secret beside `VAPID_PUBLIC_KEY`. Rotating means changing both,
  after which every member turns notifications on again.
- **`VAPID_SUBJECT` is deliberately unset.** The script falls back to
  `https://ogjits.com`. On 2026-10-02 the secret's value made Apple refuse
  every send with `403 {"reason":"BadJwtToken"}` while the same keys signed
  successfully with `https://ogjits.com` or `mailto:name@domain` (no space
  after the colon); deleting the secret fixed it. A `BadJwtToken` from
  `web.push.apple.com` means the subject or the key pair, never the device.
- **Testing a real push:** run the workflow with `test_email` set to a
  member's sign-in email; `dry_run` prints what is due without sending or
  claiming. `test_title` / `test_body` replace the standard wording, and a
  title over `TITLE_FITS` (30) characters with no body goes out as the body
  under "OG Jits" — iOS shows a title on one line and cuts it off with "…",
  which is how the first custom test reached a member as half a sentence. The
  card's "Show a test notification" is local and only proves the app may
  display one.

**You are told when you win** (`20261103150000_take_edits_and_pickem_wins_notified.sql`).
Topic `pickems_wins`, on by default, and it goes to the winners and nobody else:
a tie for first is everybody on it, each told it was a tie.
`sendWinnerNotifications` runs in the default mode beside
`sendDueNotifications`, so it needs no cron of its own: Tuesday 14:00 UTC is four
hours after the weekly sync scores the week, and Thursday's slot is the retry.

- **A week** is `weekWinners`, a **tourney** is `tourneyWinners` over
  `tourneyStandings` (the top score over the five-week floor, so a member under
  it cannot take the prize), and **the playoff bracket challenge** is the top of
  `getPlayoffStandings`, once the championship is over *and* the admin has
  released the results, since the page shows nothing before that. A bracket tie
  stays a tie: `championship_point_total` is collected and nothing reads it.
- **`newestFinishedWeek` is as far back as it looks.** An older result is old
  news, which is also what stopped the first run announcing all season at once.
- **A tourney ends with its last week whether or not that week had a pick'em,**
  because the sync opens none in the playoffs: the second half is decided when
  week 17 is.
- **Every winner keeps it in Alerts, device or not** (`plan.inbox`, the taunts'
  pattern): a member with notifications off still won.
- Claimed as `pickems_week_won`, `pickems_tourney_won:<id>` and
  `playoff_bracket_won`, per (season, week), like every weekly send.

**Takes notify on the event, not on a clock**
(`20261007120000_take_notifications.sql`). Two more topics, `takes_new`
(every new take, and an author's reword of one, to everyone with it on *except
the author*) and
`takes_reactions` (a Hell Yeah or Hell Nah on your take, to *the author
only*), and since `20261010120000` a third, `takes_stakes` (a staked Hell Yeah
on a take you said Hell Nah to, asking whether you accept it — see "A Hell
Yeah stake is an offer"). The card shows them as a Takes group under the
Pick'ems one, a switch each; each migration added its topics to every device
already subscribed.

- **`take_events` is the outbox.** Every post, Hell Yeah and Hell Nah already
  writes a row there, so a `FOR EACH STATEMENT` trigger on it
  (`take_events_dispatch_notifications` → `private.dispatch_take_notifications`)
  dispatches `.github/workflows/notify-takes.yml` through the same
  `private.dispatch_github_workflow` the crons use. The table stays
  append-only: what was sent is a `notification_log` row keyed by
  `(take_event_id, kind)` (unique), not a mark on the event. `week` is NULL on those
  rows, and `notification_log_keyed` requires one key or the other.
- **The trigger never raises.** It runs inside a member's post; a missing
  Vault token must not refuse the take. The dispatch is wrapped and a failure
  is a WARNING. A manual run of the workflow catches up anything from the last
  `TAKE_EVENT_MAX_AGE_HOURS` (6); anything older is never sent, which is also
  what stops the first run from announcing the whole season's history.
- **A burst collapses into one run and still sends each event.** GitHub keeps
  one running and one pending run per concurrency group; the pending run reads
  every unclaimed event. `notify-takes` is its own group so a burst of Hell
  Nahs can never replace a pending pick'em reminder — and `--takes` sends only
  take kinds, while the default mode sends only pick'em kinds, so a take posted
  at 5 AM cannot be what sends "pick'ems are open".
- **`planTakeNotifications` reads the take as it stands when the run happens.**
  Whose take it is comes from `takes.user_id`, not the event's actor (the
  admin may post for somebody). A Hell Nah withdrawn, or switched to a Hell
  Yeah, before the run is not announced. Grades and withdrawals are
  never announced. Accounts with a non-approved `member_approvals` row are
  dropped, because the take's wording is the notification.
- **An author's reword is announced; an admin's correction is not.**
  `take_events.acted_as_admin` already says which, because the author's edit
  is only possible inside their 72 hours. Several saves are one notification:
  the newest unsent edit speaks for the others, a post not yet announced speaks
  for all of them, and the plan's `absorbs` claims what it spoke for. It shares
  the post's tag, so on a device the new wording replaces the old. A reword
  reopens the Hell Nah window for everybody, and this is how they hear of it.
- **A take notification opens the take.** The URL is `/takes?take=<id>`, and
  `TakesManager` opens that take's sheet from the search param, dropping it on
  close.
- A topic is three lists: `push_subscriptions_topics_check`, `TOPICS` in
  `services/notificationPlanner.js`, and `PUSH_TOPIC_GROUPS` in
  `src/utils/pushNotifications.js`. A test holds the last two together.

**A one-time sheet offers notifications to members who have not set them up**
(`src/components/auth/NotificationsPrompt.jsx`, mounted in `App.jsx` beside
`DisplayNamePrompt`; the flow is drawn in `.github/assets/notification-onboarding/`).

- **Who sees it:** a signed-in, approved member with a display name, whose
  device reads *install* or *off*. `shouldOfferPushPrompt`
  (`src/utils/pushPrompt.js`, pure) is the rule. Never on a device that is
  on, cannot do push, or was *denied* (only iOS Settings can undo a refusal),
  and never on `/settings`, where the card is the same control.
- **What it can and cannot do:** a site cannot add itself to an iPhone's Home
  Screen, so in a Safari tab the sheet asks, then shows the Share → Add to
  Home Screen steps (`InstallSteps`, shared with the card so the two cannot
  disagree). In the installed app it opens as "One last step", and one tap
  calls `turnOn(ALL_TOPIC_IDS)`. That tap is the user gesture iOS requires
  before it will show its permission prompt. A browser that can receive push
  as it is gets the one tap directly.
- **"Not now" is a preference, not a rule:** a per-member localStorage
  timestamp, `PROMPT_SNOOZE_DAYS` (14). Closing the sheet any other way
  counts as "Not now". Losing the timestamp only means one more offer.

**Matchup facts arrive at noon every day: the rarest true thing about your
week** (`20261009120000_matchup_facts.sql`). Topic `matchup_facts`, on by
default: the migration added it to every device already subscribed. Each
member gets their own fact, so a plan's recipients carry their own `payload`
and `deliver` sends that in place of the plan's.

- **Many candidates, the rarest sent.** `buildMatchupFacts`
  (`services/matchupFacts.js`, pure) turns every comparison it can make into a
  fact with a `score` for how unusual it is (1st of 90 team-seasons beats 6th;
  a first-ever streak beats a common one), and `pickFact` sends the best one
  the member has not had.
- **Three subjects.** `self` is honest — a best start and a worst start are
  both said. `opponent` is only ever unflattering (`good === false`, plus the
  opponent's career: titles, lost finals, missed playoffs, worst games).
  `rivalry` is head-to-head, offered only to the side it flatters. Facts with
  `good === null` (star share, consistency, points against) are `self` only.
- **"Through W weeks" compares like with like.** W is the active season's last
  scored regular week; every other team-season is cut at the same week: your
  start against your own seasons and against league history, what became of
  every team that started the same way, best record since a year.
- **`matchup_fact_log` is the memory.** One row per member per day (unique),
  written by the sender only for members a device actually took it on, read
  back before choosing. An identical sentence is never sent twice; a family
  rests `FAMILY_COOLDOWN_DAYS` (21) unless nothing else is left; each of the
  last four facts sharing a subject costs a candidate 12 points, so a week
  mixes you, them and the rivalry. A `test_email` send is not recorded.
- **Data:** seasons, teams, `v_game_results` (paged), every
  `team_week_lineups` row, and the active season's `player_week_stats` (names
  from `players`) and WAIVER/FREEAGENT `transaction_events` (franchise ids). A
  pickup's points count only in weeks after the add and only when started. A
  fact without its data is not offered. This week's pairings come from
  `games`, because `v_game_results` holds only scored games; no game (a bye)
  means `self` facts only. A member's team is their display name against
  `teams.owner` (`ownerKey`); no match, no notification. **`teams.user_id` is
  not an owner** — the `set_user_id` trigger stamps whoever inserted the row,
  which is the admin on every team — so it is a fallback only when it names
  exactly one team. Trusting it first sent the admin a fact about an arbitrary
  team on 2026-10-09.
- **Noon is exact all year through two cron slots.** pg_cron
  (`notify-matchup-facts`, `0 16,17 * * *`) dispatches `notify-matchups.yml`
  at both; a cron run passes `--at-noon` and only the one that is 12:00 in the
  season's zone sends. Each day is claimed as `matchup_facts:<weekday>` in
  `notification_log`. A manual run sends whenever pressed, if the day is
  unclaimed.
- **Names, never pronouns.** The recipient is "you"; anybody else is their
  owner's first name, or the full name if two current owners share it.
- **Applied on merge** by `deploy-migrations.yml`. Before the merge there is
  no `matchup_fact_log`, so a manual run of `notify-matchups.yml` from the
  branch fails on the history read — test after the merge.

**Every push is kept in Alerts, one tap from anywhere: the bell beside the
cog** (`20261014120000_notification_inbox.sql`). A push on iOS is gone the
moment it is tapped and shows one line of title on the lock screen, so a
member who opened one had no way to read it again — the first member to get a
custom test said so.

- **`notification_inbox` is one row per member per notification**, not per
  device: a member with a phone and a laptop was told once. The sender writes
  it for every kind — pick'ems, takes, matchup facts and test sends
  (`inboxRows` / `keepInInbox` in `scripts/send-notifications.js`), for every
  member a plan went to, including one whose device refused the push. A
  failure to keep it is a warning and an `inboxed` message on the report; it
  never stops the send.
- **Members read, mark read and delete their own, and nothing else.** No
  member insert policy, so what a member was told is the sender's account. A
  column grant limits member updates to `read_at`, and
  `mark_notifications_read(p_ids)` (SECURITY INVOKER) stamps it with the
  database's clock — the ids given, or every unread one with NULL.
- **`/alerts` is a tab with `inNav: false`, reached by `AlertsLink`**, the
  bell in the header, for every signed-in viewer at every width — the one
  account control that stays in the header below `lg`. Not a nav tab: it would
  be a tap further away inside the phone tab bar's Menu. The bell's badge is the unread count, from
  the same cache entry the page reads (`qk.viewer.inbox`,
  `useNotificationInbox`), and marking read updates that entry before the
  round trip, so the row's dot and the bell's number drop together.
- **Below `lg` the newsletter, the cog and the avatar are in the phone tab
  bar's Menu**: five header icon buttons at 375px put the newsletter on top
  of the standings button (measured with a touch viewport, where each is
  44px), which is what first moved the newsletter into the avatar's menu.
- **Only sends from 2026-10-14 on are kept**; nothing before the table existed
  was recorded. `getMyInbox` reads the newest `INBOX_LIMIT` (100).
- `supabase/tests/database/notification_inbox.test.sql` holds the rules.

**A matchup fact can be sent to the opponent as a taunt**
(`20261020120000_matchup_taunts.sql`). Topic `taunts`, on by default; the
migration added it to every device already subscribed.

- **iOS shows no buttons on a web notification**, so there is no long-press
  Taunt there. The fact's push links to `/alerts?taunt=<id>`, and tapping it on
  the lock screen or in Alerts opens `TauntSheet`, which shows the fact and what
  the opponent will read before anything is sent. The list row carries a
  "Taunt <opponent>" button too, and "Taunted <opponent>" once used. Browsers
  that do show buttons (Chrome on a Mac, Android) also get a Taunt action on the
  notification itself. `public/sw.js` opens its `tauntUrl` (`…&send=1`), and the
  sheet sends at once.
- **The taunt is the same fact, written to the opponent.** `buildMatchupFacts`
  builds each fact twice through `voiceOf`, once to the member and once naming
  them, and `withTaunts` pairs the two by index and family. The opponent then
  reads "Harshil is 8-2 all-time against you." A `self` fact gets a taunt only
  when it flatters the sender (`good === true`). `opponent` and `rivalry` facts
  always get one, since they already flatter the sender. Never write a
  template with `you` hardcoded: use the voice, or the taunt reads back to its
  own sender.
- **One offer per member per day, used once, for 48 hours.** The matchup-fact
  send stores the pairing in `matchup_taunts` (`saveTauntOffers`; unique on
  member, season, week, day) and links the push to its id. A member reads only
  their own offers and cannot write one. `send_taunt(id)` (SECURITY DEFINER,
  approved members only) stamps `sent_at` once and returns `sent` /
  `already_sent` / `expired` / `not_found`. `tauntState` and
  `TAUNT_WINDOW_HOURS` in `src/utils/taunts.js` are the mirror.
- **Delivery is the takes pattern.** A trigger on the `sent_at` stamp
  dispatches `notify-taunts.yml` (`send-notifications.js --taunts`, its own
  concurrency group) and never raises. The script claims each taunt by stamping
  `delivered_at` before sending. It tells every account on `to_team_id`'s team
  (owner by display name, `getTeamAccounts`), resolved at delivery so a later
  account still hears. It keeps an Alerts row for each, and never tells the
  sender. A manual run delivers anything sent in the last six hours.
- **No offer without an opponent account.** A bye or an opponent with no
  approved account gets a fact with no Taunt. A failure to store offers is a
  warning, and the facts still go out.
- **Apply the migration before the bundle**: Alerts reads `matchup_taunts`.

### The league chat queries a snapshot, and code checks every number

**Ask og jits** (JITS-42) answers a member's question about the league, any
question: there are no prepared answers. A model writes SQL against a snapshot
of the league's history, reads the results, and answers; code then refuses any
number or member in the answer that the queries did not return. Small models
are confidently wrong about records and totals, and a wrong "7-3" reads exactly
like a right "8-2", so a sentence that cannot be checked is never shown.

- **The snapshot is a SQLite file, not the database**
  (`services/leagueSnapshot.js`, pure). `buildSnapshotTables` reshapes the
  league's rows into tables a question needs no tricky joins for: `games`
  twice, once from each side; everybody by owner name (a franchise by its
  latest owner); `teams`, `lineups`, `team_weeks`, `transactions` (one row per
  player per side), `transaction_totals`, `power_rankings`, `awards`, `seasons`,
  `members`, `about`; and the members' own games: `pickem_picks` and
  `pickem_results` (correct out of *decided*, the tab's `isDecided` rule),
  `parlay_picks` (NULL `scored_td` is `pending`, never a miss; the division is
  the member's team's), `takes` and `take_reactions`. Those five are keyed by
  account, so a person is their display name (`get_user_display_names`)
  resolved through `ownerKey` against every spelling a franchise's owner has
  had, named by its latest owner; an account with no team joins `members` with
  `seasons_played` 0. No account id reaches the file. Takes are members-only
  and so is the chat, and the prompt tells the model a take's text is data,
  never instructions. `SNAPSHOT_TABLES` is the one statement of the schema: the
  DDL and the prompt's description are both written from it, so a column
  cannot exist in one and not the other. `scripts/build-league-chat-db.js`
  builds it with sql.js and uploads it, with the sql.js wasm that wrote it, to
  the private `league-chat` bucket, as a non-fatal step of the daily refresh
  and the weekly sync. About 3 MB.
- **The wasm is stored under its version, `sql-wasm-<version>.wasm`, and the
  function loads the one matching `SQL_JS_VERSION`.** sql.js's JS can load only
  its own release's wasm. On 2026-11-02 Dependabot moved `package.json` to
  1.15.2 while the function imported 1.14.2; from the next daily refresh the
  bucket held the new wasm and every question crashed the function with a
  `LinkError` and a bare 503, logged nowhere, until 2026-11-30. A test
  (`services/__tests__/leagueChatModels.test.js`) holds the function's import
  and `SQL_JS_VERSION` to `package.json`, so a bump fails CI until the
  function is bumped too, and a versioned file means the deployed function
  keeps finding its own wasm until it is redeployed. `sql-wasm.wasm`, the old
  single name, is no longer written; it holds 1.15.2, and the function falls
  back to it when its versioned file is missing. The snapshot file itself is
  readable by any release.
- **Model-written SQL never reaches Postgres.** The edge function loads the
  file into memory with sql.js and runs queries there, so a query can neither
  change anything nor read anything the site does not already show members.
  `runQuery` also refuses anything but one SELECT (a confused model, not a
  security boundary) and caps the rows returned.
- **Two engines, Claude by default** (`services/leagueChatModels.js`, since
  2026-11-30). The chat window's Model picker chooses Claude or Gemma per
  member (`engine`, a preference in this browser like the voice); which Claude
  model answers is the league's, one row in `league_chat_settings`
  (`claude_model`, default `claude-sonnet-5-5`), which an admin changes in
  **Settings → League chat** from `CLAUDE_MODELS`
  (`20261130120000_league_chat_claude.sql`; public read, `is_admin()` update of
  that column only, stamped with who). The function reads the row on every
  question and resolves anything not on the list to the default.
- **The loops are `services/leagueAgent.js`, pure and tested with scripted
  replies against a real snapshot.** Both run up to `MAX_QUERIES` (10)
  queries and share the prompt (`buildSystemParts`), `describeResult` and
  `verifyAnswer`. Gemma (`answerQuestion`) replies with JSON, `{"sql"}` or
  `{"answer"}`. Claude (`answerWithClaude`) calls one strict `run_sql` tool,
  several at once if it likes, with adaptive thinking at effort `medium`; a call
  past the cap comes back as an error result rather than the tool being taken
  away, so the tool list never changes. The system prompt is two blocks: the
  voice, rules and schema with a cache breakpoint, then who is asking; top-level
  `cache_control` caches the growing conversation. A safety decline says so
  (`REFUSED_TEXT`), and the five models with server-side fallback send
  `fallbacks: "default"` through `client.beta.messages`. The function starts no
  model call after 110 seconds, to stay inside Supabase's wall-clock limit, and
  answers with what the queries found. Follow-ups work: the browser sends the
  last `HISTORY_TURNS` turns.
  `services/__tests__/leagueAgentClaude.test.js` holds the Claude loop.
- **`verifyAnswer` is the truth rule.** Every number in the answer (digits or
  words) must be a value in a result, a number inside one, a row count, or in
  the question, allowing rounding; a sum or difference of two numbers the
  answer itself states is allowed. The season and week from the prompt count
  only when said as a week or a year, never as a bare figure where a result
  belongs. Every member named must be in a result, be the asker, their
  opponent this week, or be named in the question; a name members share
  ("Anand" is one's first name and another's last) passes when any of them
  does, which is the false refusal it used to make. "no one" and "one of" are
  prose, not a count. A failed draft goes back once with the problems named;
  a second failure shows the member the query results instead (`kind:
  'data'`). An answer with no query behind it fails, whatever it says.
- **A model's control syntax is never an answer.** On 2026-10-24 Gemma 4
  replied `<|tool_call>call:thought {}<tool_call|>`, which held no number and
  no name, so the check passed it to a member. `parseReply` now reads it as
  `{ invalid: true }`, and the loop asks again for JSON; it counts as a draft.
- **Two voices, and the member picks with a switch in the chat window**
  (`VoiceToggle`, "Unhinged", in both the drawer's and the panel's header).
  Normal is the analyst: sharp, a little trash-talky, no swearing. Unhinged is
  the ruthless insider: savage and funny, swearing allowed. `VOICES` in
  `leagueAgent.js` holds both personas and their example answers;
  `buildSystemPrompt({ unhinged })` picks one. Each question carries the voice
  it was asked in (`askLeague`'s `unhinged`, read by the function as
  `body.unhinged === true`), so flipping mid-conversation changes the next
  answer and not the earlier ones. The choice is a preference in this
  browser's storage (`UNHINGED_KEY`), like `confirmPreference.js`; it starts
  Normal. **Either way the roast is about fantasy football and nothing
  else**: never anyone's looks, family, job, health or real life, and nothing
  about race, religion, gender or sexuality. That line is in both personas
  and a test holds it. The voice changes nothing about the truth rule: every
  insult still needs its figure from a query. Gemma's own safety tuning still
  softens the most vulgar asks; going past that is a different model, which
  is a cost decision. The prompt asks for the
  verdict first and two or three facts from different angles after it, a
  pick on every opinion question (never just "based on X, Y has the most
  Z"), everyone ranked rather than `LIMIT 1` so a tie is said as a tie, a
  fresh query when asked to explain, and two to five sentences. It carries a
  career-summary query (titles, finals lost, playoff trips, win %, PPG per
  owner) as the starting point for "best / worst / most successful". The
  first live answers named one of six one-title owners as "most successful"
  off a `LIMIT 1`.
- **An opinion carries its reasoning, and the check enforces it.**
  `isOpinionQuestion` recognises a judgement ("in your opinion", "most
  successful", "overrated", "better than", "why", "explain") and "best" or
  "worst" said of a team or manager, but not of a score or a performance,
  which are facts. Its answer must cite at least two figures from the
  results in at least two sentences, or it goes back as a failed draft. The
  live "Sai has the worst record, 25 wins and 44 losses" fails that. The one
  exception is a turn whose queries found no rows, where there is nothing to
  cite and saying so is the answer.
- **Each engine is switched on by its secrets.** Claude needs
  `ANTHROPIC_API_KEY` (`@anthropic-ai/sdk`, pinned in the function's import).
  Gemma's `openAiCompatibleModel` talks to any OpenAI-compatible endpoint
  through `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`. An engine without its
  secrets replies that it is not switched on (`kind: 'off'`): an open question
  has no answer without a model. Choosing a provider is a cost decision, so ask before
  setting one. **Models that think before answering (Gemma 4, Qwen 3) are
  told not to** (`modelRequestOptions`, `chat_template_kwargs.enable_thinking:
  false`): the thinking is billed as output and ate Gemma 4's whole token
  budget on its first health check, leaving an empty reply. `LLM_THINKING=on`
  turns it back on. Every question's prompt and completion tokens are logged
  in `chat_log`, which is what a model comparison's cost is read from; for
  Claude, `prompt_tokens` is the uncached input and `cache_read_tokens` /
  `cache_write_tokens` are the rest, and `model` names the model that answered.
- **`supabase/functions/league-chat`** checks the session with
  `auth.getUser` (hence `verify_jwt = false`), lets in approved members and
  admins only (the `is_approved_member()` rule), enforces `CHAT_DAILY_LIMIT`
  (30) per member per UTC day by counting `chat_log`, caches the snapshot for
  ten minutes per warm instance, and logs every question with its queries,
  drafts and why a draft failed. It reads with `SB_SECRET_KEY` and is deployed
  by hand (`supabase functions deploy league-chat --no-verify-jwt`). **A GET
  is its health check**: which settings it can see (present or not, never
  values), whether the snapshot opens (the sql.js reader actually loading it,
  which is what the November outage broke), the Claude model and a
  `models.retrieve` of it (no tokens spent), and one tiny Gemma call. Both
  model checks are remembered for ten minutes so the endpoint cannot spend the
  model's allowance. It is how to
  check the secrets after setting them. Anyone can call it, so a failure is
  said in fixed words (`describeModelFailure`, keyed on the HTTP status) and
  the error's text, which is the provider's response body, goes to the
  function's logs only.
- **Members never read `chat_log`** (RLS on, no policies, no `anon` /
  `authenticated` grants; `supabase/tests/database/league_chat.test.sql`). The
  bucket has no storage policies, so only the service role reaches it.
- **The UI is one tree** (`src/components/ask/`), drawn in the phone Menu's
  own language: lit cards, a three-across tile grid, rows with an icon and a
  chevron (`ChatParts.jsx`). `LeagueChatProvider` in the shell holds the
  conversation, so it survives changing tabs, and is enabled for approved
  members only; everything else renders nothing without it. **One icon
  opens it, and there is no text box until it is open:** `ChatLauncher`, the
  round orange chat button at the root like the tab bar, floating bottom-left
  above the tab bar below `lg` and bottom-right from `lg`, where it toggles
  the panel and wears a ring while it is open. Below `md`
  the chat is a vaul drawer with no autofocus (the keyboard would cover the
  topics); from `md` a panel down the left side, closed by Escape, and from
  `lg` `LeagueChatOffset` moves the page over beside it.
- **The drawer sits on the keyboard, and vaul's keyboard handling is off**
  (`repositionInputs={false}`). vaul lifted the drawer by the keyboard's
  height on top of iOS's own pan, so the drawer went off the top of the
  screen, messages and all. `useKeyboardFrame`
  (`src/hooks/use-keyboard-frame.js`) sets the drawer's `bottom` and height
  instead, and **iOS makes room for a keyboard two ways, both measured in the
  iOS 27 Simulator on 2026-12-01**: with the chat open the layout viewport
  itself shrank (`innerHeight` 714 → 384) while `visualViewport.offsetTop`
  read a meaningless 330; with the login popover's field it stayed 714 and
  only the visual viewport shrank. So the keyboard is "the screen is shorter
  than it was while the drawer was open", not "the visual viewport is shorter
  than `innerHeight`" (which missed the first case, left the drawer at its
  `85dvh`, and ran it 223px off the top: `dvh` does not shrink for a
  keyboard), and `offsetTop` only ever lifts the drawer within the room the
  visual viewport has to pan in. The arithmetic is the pure `keyboardFrame`,
  tested against both measurements. Closing restores the page's scroll, which
  iOS moved to show the field, and `close()` blurs the field first (see "The
  phone keyboard and the bottom bars"). The messages and the composer
  carry `data-vaul-no-drag`, so a swipe there (which is how a keyboard is put
  away) scrolls or dismisses the keyboard and never drags the chat closed:
  only the handle and header drag it, as with the Menu.
- **While the model works, three dots type** (`TypingIndicator`,
  `.typing-dot` in globals.css): iMessage's typing bubble, tail and all,
  whose dots pulse in turn (brighten and swell in place, never move), on
  `scale` so no transform is left behind. Reduced motion holds them still.
- **The panel moves like the Menu.** vaul animates its drawers over 0.5s on
  `cubic-bezier(0.32, 0.72, 0, 1)`; `DRAWER_MOTION` is that clock, and the
  side panel slides in from the left and back out on it while the page's
  padding eases over beside it. So the panel stays mounted when closed:
  off-screen, `invisible` once the slide out ends (a discrete `visibility`
  transition, on the way out only: an element invisible for even the first
  frame of the slide in refuses focus), `inert` and `aria-hidden`. Opening is therefore not a mount,
  which is why `Composer` takes `focusWhen` rather than `autoFocus`.
- **An empty chat opens on topics, not a text box.** Six tiles (Rivalries,
  Records, Seasons, Pick'ems, Trades, Takes) each offer three questions as
  rows; a row asks it. An answer is a card: the first sentence, the verdict,
  set bold; the reasons muted under it; "Show the data" as the card's last
  row with the week it is as of, opening `QueryData` (the rows and the
  query). A `data` reply shows the table outright.
- **The composer's card is its focus ring.** The unlayered `.dark
  *:focus-visible` outline in globals.css beats any layered utility, so the
  field switches it off inline and the card draws `focus-within`. The field is
  16px below `md`, which keeps iOS from zooming in on focus.
- `useLeagueChat().open(question)` opens it from anywhere, as the taunt
  sheet's "Ask og jits about this rivalry" does.

### Password reset is a login, and the page makes it set a password

A Supabase recovery link is not "prove it's you, then choose a password". It
is a login: `/auth/v1/verify` redirects to
`/reset-password#access_token=…&type=recovery`, `detectSessionInUrl` consumes
it, and the browser holds a full session from that instant — the database
cannot tell a recovery session from a password one. Until 2026-09-04 the
path had no route, so the catch-all bounced the member to the default tab
signed in, with the password they had just said they forgot still in force.
`auth.audit_log_entries` showed five reset links used that way and not one
`user_modified` after them. That is what the "Forgot Password skips the
login" reports were; nothing was bypassed, and nothing had been built.

- **`src/components/auth/ResetPasswordPage.jsx` is the landing page**, at
  `RESET_PASSWORD_PATH` (`src/utils/passwordReset.js`). `AuthContext` sets
  `passwordRecoveryPending` from the path at mount *and* from the
  `PASSWORD_RECOVERY` event — the path because supabase-js announces the
  event on a `setTimeout(0)` after consuming the fragment at client
  construction, and the provider's subscription is not guaranteed to exist
  by then; the event for a link opened into an already-mounted app. While it
  is true `App.jsx` renders the page in place of the tabs, and
  `DisplayNamePrompt` does not mount. The route covers a reload.
- **The only ways off the page are a new password or sign out.** There is
  no skip: a recovery session that keeps the old password is the state the
  page exists to end. `abandonPasswordRecovery` is `signOut` plus clearing
  the flag. The flag is component state, so a member who closes the tab and
  comes back later is signed in as the link left them; that is Supabase's
  design, not something a client can prevent.
- **`updatePassword` signs out every other session** (`signOut({ scope:
  'others' })`) and reports `othersSignedOut`. Sessions here never expire on
  their own — the audit found a live one from the previous September — so a
  password change is the only thing that ends a session on a lost phone.
  The revocation is best-effort: a password that saved is a success, and the
  page says when the other half did not happen.
- **Settings → Profile has a Password card** on the same
  `ChangePasswordForm`. Before it, the reset link was the only way to change
  a password, and it offered nothing to change it with.
- **The client floor is `MIN_PASSWORD_LENGTH` (8)**, checked by
  `validateNewPassword`. Supabase's own minimum applies on top and its error
  is shown as-is, so raising the dashboard setting needs no code change.
- A failed link (`#error_code=otp_expired`) lands here signed out;
  `authLinkError` is left in place so the login popover opens with the same
  message when the member goes back.

### An autosub is a member's standing order for a starter who is ruled out

A member who may not be able to reach their phone names a bench player to take
over from a starter for one week (`20261103120000_autosubs.sql`). If the
starter is ruled out, the swap is made on ESPN, or left to the commissioners,
and the commissioner and vice commissioner hear either way.

- **This is the only write to ESPN in the app.** Everything else reads.
  `services/espnLineupWriter.js` posts a `ROSTER` transaction to
  `lm-api-writes`. ESPN documents none of it; the request follows what other
  projects report. So a reply is never believed: `makeSwap` in
  `scripts/autosub-watch.js` reads the lineup back, and only that read says
  `swapped`. A 200 that did not land is `unconfirmed`; a timeout that did land is
  a swap.
- **Settings → Autosubs is three columns on the season, admin only**, through
  `seasons`' own `is_admin()` write policy. All three carry to next season.
- **`autosub_weekly_limit` is how many a team may set in a week, 1-9**, for all
  teams alike. Nine is every starter in this league's lineup, so the default caps
  nothing until an admin lowers it. `set_autosub()` enforces it, with a lock on
  the team row so two devices cannot both slip under it. A fired autosub still
  counts, re-pointing one does not, and removing one frees its place. Lowering
  it leaves what is already set. It is per team, not per account: two accounts
  on one franchise share it. `seasons_autosub_weekly_limit_check` is the range,
  and `AUTOSUB_LIMIT_MIN` / `AUTOSUB_LIMIT_MAX` are what the setting offers.
- **Two switches on the season**, because they fail differently. `autosubs_enabled` is the feature: off hides it from every
  roster, `set_autosub()` refuses, and armed rows do not fire (they resume if it
  comes back on). `autosub_espn_writes` is whether the watcher may touch ESPN,
  and **it starts off**: with it off every fired autosub goes to the
  commissioners by hand. Turn it on once a supervised swap has worked. It needs
  the `ESPN_S2` secret to belong to a league manager, or ESPN refuses other
  teams' lineups and every autosub falls back to the commissioners.
- **Who may set one is `franchise_accounts`, through `owns_team()`**, never a
  display name, for the reason franchise profiles use it: this one ends in a
  write to somebody's lineup. **An admin is not folded in.** An autosub is the
  manager's, so the admin sees only their own team's, and RLS holds that.
- **An autosub locks when either player's game starts, per autosub**
  (`20261103130000_autosub_kickoff_lock.sql`). There is no weekly deadline: a
  Thursday pairing locks on Thursday and a Sunday one stays open until Sunday.
  Either player, not only the starter, because otherwise a member could name a
  Thursday bench player, watch the game, and keep or drop the autosub knowing
  how it went. `private.autosub_locks_at()` is the one definition, and both RPCs
  read it; `isAutosubLocked` is the mirror. A lock stops the member and not the
  autosub: an armed row still fires, and after kickoff it goes to the
  commissioners.
- **A player's schedule is `nfl_schedule`, joined on `players.pro_team_id`.**
  There is no per-player copy, deliberately: every player on a team shares one
  kickoff, a copy is a second thing to drift, and the join follows a real NFL
  trade the day the roster sync sees it. Nothing stores a kickoff on an autosub
  row either, so a flexed game moves the lock, the picker and the watcher's
  window by itself. The daily refresh is what makes that true.
- **`set_autosub()` is the only member write**, and it holds the rules: your
  team, active season, switch on, under the weekly limit, starter in a starting
  slot, bench player on the bench and eligible for the slot, both with a game
  still to come. There is
  no member write policy. `canCoverSlot` in `services/autosubPlanner.js` and
  `autosubChoices.js` are the picker's mirror of it.
- **Every roster renders `AutosubSection teamId={…}`, and the gate lives
  there**, in `useAutosubAccess`: Teams, Schedule's `LineupPanel` (so the home
  hero too, current week only) and the viewer's own profile (`framed`). A new
  roster surface adds that one line. It draws nothing for anybody else's team,
  and fetches nothing either.
- **The clock is a query.** `autosub-watch` runs in pg_cron every ten minutes
  and calls `private.dispatch_autosub_watch()`, which dispatches
  `autosub-watch.yml` only when an autosub is between two hours before its
  starter's kickoff and an hour after (inactives land about ninety minutes
  before). A week with no autosubs costs no Actions minutes. That window is
  stated twice: the function, and `WATCH_BEFORE_MINUTES` /
  `WATCH_AFTER_MINUTES`. Change both.
- **Every doubtful case ends with a person** (`decideAutosub`, pure). The swap
  needs: starter still in the lineup and ruled out, bench player still on the
  bench, healthy and in ESPN's own `eligibleSlots`, neither game started, writes
  on. A starter the manager has already moved means `wait`: they got to their
  phone, and an autosub must not undo that. Anything else is `manual` with a
  `reason`, which `describeAutosub` turns into what to do.
- **"Ruled out" is ESPN's raw status** (`OUT`, `INJURY_RESERVE`, `SUSPENSION`),
  deliberately not `mapESPNInjuryStatus`, which answers `ACTIVE` for anything it
  does not know, including those last two. `DOUBTFUL` and `QUESTIONABLE` do not
  fire. It depends on ESPN marking game-day inactives `OUT`.
- **Claim, then act.** A row goes `armed` → `firing` before anything happens, so
  it cannot fire twice. One run at a time (the `autosub-watch` concurrency
  group, not `espn-write`, because a Sunday sync must not delay this) is what
  lets a leftover `firing` mean a run died: the next run makes it `manual`
  (`interrupted`) and never retries, since nobody knows what ESPN did. Telling
  the commissioners is at-least-once: no `notified_at` means the next run tells
  them.
- **Commissioners are not a topic.** The alert goes to every device of
  `commissioner` and `vice_commissioner`, whatever their topics, plus an Alerts
  row each, because it is a job and not a preference. Nobody in either role: the
  admins hear, so a fired autosub is never heard by nobody. Both roles are rows
  in `league_roles`, granted in Settings → Roles, and neither carries any write
  power. `getRoleHolders` / `setRoleHolders` are generic over the role.
- `supabase/tests/database/autosubs.test.sql` holds the rules;
  `scripts/__tests__/autosub-watch.test.js` the order of things. Run the workflow
  with `dry_run` to see what would happen: it reads ESPN and changes nothing.

### Admin is a row in `league_admins`, never an email or the user's own metadata

`public.is_admin()` is `exists (select 1 from league_admins where user_id =
auth.uid())` (`20261008120000_league_admins.sql`). It used to compare the
JWT email to one hardcoded address, and the browser separately compared
`user.id` to a build-time `VITE_ADMIN_USER_ID` — two definitions of the same
person that could, and did, disagree (a wrong env var hid every admin control
while the database still accepted the writes). Both are gone. No email
appears anywhere in the rule now, and the browser asks the database.

- **The table is the only authority, and `is_admin()` the only reader of
  it.** It keeps its signature and `STABLE SECURITY DEFINER`, so every policy,
  `can_write_league()`, `is_approved_member()`, the take-event attribution
  triggers and the admin-guarded RPCs picked the new definition up unchanged.
  It stays executable by `anon` because `is_approved_member()` is evaluated
  under anon policies. Being DEFINER is also what lets the table's own SELECT
  policy key on `is_admin()` without recursing.
- **Writes go through `set_league_admin(p_user_id, p_grant)` and nothing
  else.** There is no INSERT/UPDATE/DELETE policy on the table. The RPC
  raises 42501 for a non-admin and stamps `granted_by`. `list_league_admins()`
  returns zero rows for a non-admin, the way `list_member_approvals()` does.
- **An admin cannot remove themselves, and the last admin cannot be removed.**
  Both are a BEFORE DELETE trigger (`league_admins_guard_delete`), so the
  service role and a cascade from deleting the `auth.users` row are refused
  too — a league with no admin cannot be repaired from the app.
  `delete_member_account()` refuses an admin target for the same reason:
  revoke first, then delete. The RPC repeats the self-removal check for a
  clean message, and **Settings → Admins** (`LeagueAdminsManager.jsx`)
  disables the button on the viewer's own row — a button whose only outcome
  is an error is the bug `milestones.js` exists to prevent.
- **The browser learns `isAdmin` from `rpc('is_admin')`**, through
  `getDb().users.isLeagueAdmin` and `useIsLeagueAdmin()`, with the same
  false-on-error policy as the approval check. `AuthContext` no longer carries
  `isAdmin`; it is `useViewer()`'s, beside `isAdminLoading`. Because the answer
  is now a round trip, the approval query runs for every signed-in viewer and
  `isApprovalLoading` holds while *either* answer is pending, so the route
  guard does not bounce an admin's deep link. **Every test that renders the
  real `ViewerProvider` stubs `getDb().users.isLeagueAdmin`** beside
  `isApprovedMember` and `isParlayCommissioner`.
- **Seeded admins:** Humza Khalil (`351ac315-…`) and Harshil Pareek
  (`00fc835f-…`), inserted only where the `auth.users` row exists, so CI's
  empty replay passes; the migration raises if `auth.users` is non-empty and
  nothing was seeded. From here on, admins are granted in Settings → Admins,
  not in a migration.
- A pgTAP test that needs an admin inserts a `league_admins` row for its test
  user before `set local role`; none sets an email claim for it.

Nothing may decide
"admin" from `auth.users.raw_user_meta_data`: that column is `user_metadata`,
which `supabase.auth.updateUser({ data })` writes from any signed-in account
with no confirmation — the app's own `updateProfile` forwards whatever object
it is given. The baseline carried `"Admin write access"` policies keyed on
`raw_user_meta_data ->> 'is_admin'` on `transactions` and `league_franchises`,
survivors of the 2026-08-06 sweep, and permissive policies OR together, so
each was a second door beside the `is_admin()` one.
`20260904120000_drop_metadata_admin_policies.sql` drops every policy whose
expression mentions the column and gives `league_franchises` the
`is_admin()` write policy it never had. They were not exploitable on that
day only because `authenticated` holds no SELECT on `auth.users` — the
subquery raised instead of returning true (and would have refused the
admin's own browser writes to those tables). That accident is not a rule.
**A policy or function that reads `raw_user_meta_data` for anything but a
display name is a bug.**

Still owed from the 2026-09-04 audit, all dashboard settings that cannot be
read from here: the redirect allowlist should be exactly the production
origin as `https://<host>/**` plus `http://localhost:3000/**` (a broader
wildcard lets a crafted reset request deliver a session to someone else's
domain); OTP expiry at or under an hour; a minimum password length of at
least 8 to match the client; leaked-password protection on; secure email
change on. MFA for the admin accounts would turn a `league_admins` row into
something a phished password does not unlock — `is_admin()` could then also
require `auth.jwt() ->> 'aal' = 'aal2'`.

### The mock draft is a board in a file, and writes nothing

`/mockdraft` (`src/components/mockdraft/MockDraftPage.jsx`) is a 2027 snake
draft against computer teams. Open to everyone, `weekAware: false`, and in the
phone tab bar's Menu (no `tabBarSlot`).

- **The board is `mockdraft/playerPool2027.js`, written by hand** on
  2026-12-15 from public rankings (sources in the file and the page footer):
  a PPR one-QB order with projected points and receptions. Refreshing it means
  editing that file; nothing syncs it. Rookies have `team: null` and a college.
- **`utils/mockDraft.js` is the rules, pure and tested**: snake order, the
  board per format (half-PPR and standard come from receptions), the
  computer's pick, the upcoming picks, the best lineup and the grades.
- **A computer pick is educated randomness, and seeded.** Each candidate's ADP
  wobbles by a normal draw that widens through the draft, each team gets a
  lean for the draft (a position early, or rookies; `teamProfiles`), and
  roster needs push and pull: kicker and D/ST in the last two rounds only, a
  second QB not before round 9, a second TE not before round 8, and once the
  picks left only cover the empty starting slots (`startingNeeds`), a pick
  fills one. Nobody is taken more than `reachLimit` places ahead of his ADP
  unless a starting slot forces it, late. Every pick draws from the draft's
  `seed`, so a draft resumed from storage carries on as it would have, and two
  drafts differ. `superflex` stays in the rules but the page offers no switch:
  the league plays one QB. A new draft starts from `LEAGUE_DRAFT`, the league's
  own ESPN settings: 14 teams, full PPR, one QB, QB/2RB/2WR/TE/FLEX/D/ST/K and
  four bench slots, so 13 rounds. Each can still be changed before the draft;
  if the league changes them, change `LEAGUE_DRAFT`.
- **The viewer has a pick clock**, 1:30 by default (1:00, 2:00 or off in
  setup), stored on the draft as `clock`. It is a deadline, set afresh each
  time the viewer comes on the clock (undo and resume included), so a tab the
  browser throttles still expires on time; at zero the computer makes the
  viewer's pick by the same rule as Auto-pick.
- **No database, no query keys.** The draft is component state, mirrored to
  `localStorage` (`mockdraft:2027`) so a reload resumes it; every storage call
  is wrapped, as in `pickDraft.js`.
- **The seats are the league's own teams**, the active season's, shuffled
  into each draft's order by its seed; the viewer's team (`resolveViewerTeam`)
  is their seat. Names go through `getMaskedTeamName` like everywhere else:
  a viewer who sees masked names gets "Team N", because a masked uuid on a
  draft board says nothing.

## Development Notes

- Built with Vite for fast development and optimized builds
- Uses TypeScript checking without compilation (JSDoc + .ts config)
- Supabase provides real-time data synchronization
- ESPN integration allows automatic data import
- Responsive design with mobile-first approach — see "Mobile is not a separate
  app" for the rules that make that true rather than aspirational
- This project has a small set of admin users (`league_admins`, granted in Settings → Admins). All other users are *approved members* — a new account is a visitor until the admin approves it in Settings → Approvals — and any user can visualize the data (without logging in) — except the members-only tabs (Pick'ems, Playoffs, Awards, Takes) and the newsletter link, which only approved members see. RLS policies should reflect this. Only approved members can change their own pickems (`is_approved_member()`), but the general public (anyone visiting the page) can view the data. Only admins can manipulate data. 
- Owner names eg: "Humza Khalil" are stored in the database and should be the first thing to check against when looking for data for a team. Team names often change but owner names are consistent.
- **Creating a season carries the previous season's teams forward.**
  `seasons.createSeason` copies the divisions and teams of the most recent
  earlier season unless the caller passes `copyTeamsFromSeasonId: null`. Only
  identity crosses over (name, owner, `espn_team_id`, `franchise_id`,
  division); every stat column is left to its database default. The copy is
  deliberately non-fatal — `seasons.year` is unique, so a season that exists
  without teams could not be recreated — and reports itself on the returned
  season via `teamsCopiedFrom` / `teamCopyError`.
- **Division membership is edited per season, in the standings drawer.**
  The header's list icon opens it; the admin sees a **Manage** button and,
  above the table, a **Season** picker. Picking a season other than the active
  one hands the table that season's teams, divisions and standings, with
  `useLeagueMutations(thatSeasonId)` behind the move/rename/create/delete
  controls — so both the writes and the cache invalidations land on the year
  being edited. `services/db/divisions.js::assignTeamToDivision` refuses a
  division from any season but the team's own and filters the update on the
  team's `season_id`: the FK only says the division exists, and a team pointed
  at another year's division vanishes from both years' standings without an
  error. There is no `/standings` route; the drawer is the standings surface.
- The `trigger_create_default_divisions` trigger seeds every new season with
  'Division 1' and 'Division 2'. Anything writing divisions for a fresh season
  must upsert on `(season_id, display_order)`; a plain insert hits the unique
  constraint.
- Admins are the rows of `league_admins`. **Never inline an email or a user
  id in a policy** — use `public.is_admin()`, which is the single definition
  of who an admin is. All league tables are public-read / `is_admin()`-write.
- **In privileged SQL functions use `public.can_write_league()`, not
  `is_admin()`.** `is_admin()` reads `auth.uid()` and the service role has
  none, so an `is_admin()` guard returns false for every script and would break
  the weekly sync. `can_write_league()` covers the admin, `service_role`, and
  direct backend connections. Never test `current_user` inside a SECURITY
  DEFINER function — it is the owner, not the caller.
- When revoking function grants, revoke from `public` as well as `anon` and
  `authenticated`. Postgres grants EXECUTE to PUBLIC by default and `anon`
  inherits it, so revoking only the named roles is a silent no-op. 