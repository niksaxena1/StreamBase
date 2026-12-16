# Daily data pipeline

The daily SpotOnTrack pipeline is started and supervised by the Supabase database
(pg_cron), not by GitHub schedules. GitHub starts cron jobs on this repo 5-7 hours
late (Oct 2026: a 05:07 UTC cron started at 11:06-12:12 UTC), so data used to land
between 14:30 and 18:00 UTC. A `repository_dispatch` request starts a workflow
within seconds. Since 2026-10-15 the start is 12:00 UTC (16:00 Abu Dhabi): at the earlier
05:07 UTC start SpotOnTrack had not re-checked many tracks yet (113-135 own stale fixes a day vs
0-2 in the afternoon; competitor frozen tracks doubled). Own-catalog and competitor pipelines stay separate: separate
workflows, concurrency groups, configs, dispatch event types and Supabase schemas.

```mermaid
flowchart LR
  Tick[pg_cron every 5 min, 11:00-16:55 UTC<br/>ops.pipeline_tick] -->|12:00 own / 12:16 competitor| R[repository_dispatch stage=refresh]
  R --> WF[SOT Own / Competitor Daily Pipeline]
  WF -->|pipeline_record_stage| Stages[(ops.pipeline_stage_runs)]
  Stages -->|refresh success + 10 min| S[repository_dispatch stage=sync_export]
  S --> WF
  WF -->|ingested| Ingest[(public / competitor ingestion_runs)]
  WF -->|own only: gh workflow run| Fix[RapidAPI Stale Track Fix]
  Fix -->|gh workflow run| Artist[Artist Tools Daily]
  Tick -->|17:30 UTC deadline, not ingested| Alert[(ops.pipeline_alerts)] --> Mail[Edge Function pipeline-alert<br/>Gmail SMTP 465]
```

## How a day runs

| Step | Own catalog | Competitor |
| --- | --- | --- |
| Refresh dispatched | 12:00 UTC (16:00 Dubai) | 12:16 UTC (16:16 Dubai) |
| Sync + export dispatched | 10 min after refresh reports success | same |
| Deadline alert | 17:30 UTC (21:30 Dubai) | 17:30 UTC |
| GitHub fallback (`stage=full`) | 16:00 UTC cron | 16:30 UTC cron |

The two universes share one SpotOnTrack login, so their starts stay 16 minutes apart.

- **Workflows:** `sot_own_daily_pipeline.yml` and `sot_competitor_daily_pipeline.yml`.
  Each listens for `repository_dispatch` (`own-pipeline` / `competitor-pipeline`) with
  `client_payload: {stage: refresh|sync_export, run_date}`, plus `workflow_dispatch`
  (stage `full|refresh|sync_export`) and a late fallback cron that runs `full`.
  Shared setup lives in `.github/actions/sot-setup`.
- **Waiting:** the scheduler waits for SpotOnTrack to process the refresh, so no runner
  sleeps. Only `stage=full` (manual or fallback) sleeps 600 s before syncing.
- **Progress:** each job calls `scripts/pipeline_record_stage.sh`, which posts
  `started|success|failure|skipped` to the service-role RPC `pipeline_record_stage`.
  It never fails a job. Dry runs record nothing.
- **Idempotent:** a precheck skips the run when that universe's `ingestion_runs` already
  has a success for the run date (unless `force_reingest`).
- **Retries (scheduler):** refresh is re-dispatched once after a failure or after 45 min
  without success. The sync/export attempt limit is configurable. The scheduler waits
  15 min after a reported failure, 60 min for the latest dispatch to start, or 150 min
  after that dispatch reports `started` without a terminal status.
- **Alerts:** the outbox queues one row per problem per day. The Edge Function leases
  rows for 10 min to keep overlapping scheduler checks from sending the same alert.
  A confirmed SMTP failure releases the lease for the next flush. Workflow steps
  still email their own failures via `.github/actions/notify-email`.

Configuration lives in `ops.pipeline_config` (enable flag, times, wait, deadline,
attempt limits). Orchestration state is in `ops.pipeline_stage_runs`,
`ops.pipeline_dispatches` and `ops.pipeline_alerts`. The `ops` schema is not exposed
to the Data API. Migration: `supabase/migrations/20261011020521_add_db_orchestrated_pipeline.sql`.

Own-catalog sync/export retries keep CSVs from earlier attempts, including partial
exports from a failed attempt. For a run dated UTC today, the pipeline restores
those files from Storage, skips dashboard sync if any were restored, and downloads
only playlists whose CSV is missing or fails its row-count checks. Approved empty
playlists are reusable too. A failed export still fails the job and blocks ingestion.
If restore cannot verify every requested object, the pipeline discards the restored
files and does a full run. Use `force_reingest` to export everything again for UTC
today. Dry runs never restore or upload files.

Historical own-catalog runs restore and validate the requested date's complete
export set without using SpotOnTrack or uploading to Storage. The workflow allows
retries of the requested date and blocks ingestion if a newer attempt exists.
The own-catalog apply RPC preserves membership on every date after a historical
replay, including gaps between snapshots. The workflow gate also protects later
analytics that depend on the earlier snapshot. Competitor runs store live exports
under `competitor-exports` for 45 days for replay, and the competitor importer rejects dates
with newer ingestion attempts.

## Setup (owner, once)

1. Create a fine-grained GitHub token for `niksaxena1/StreamBase` with
   **Contents: read & write** and **Actions: read & write**, then in the Supabase SQL
   editor: `select vault.create_secret('<token>', 'github_dispatch_pat', 'StreamBase pipeline dispatch');`
   To rotate: `select vault.update_secret((select id from vault.secrets where name = 'github_dispatch_pat'), '<new token>');`
2. Supabase dashboard → Edge Functions → Secrets: `NOTIFY_SMTP_PASSWORD` (Gmail app password).
3. Deploy the alert function: `supabase functions deploy pipeline-alert --no-verify-jwt`.
   It takes no input and only sends rows already queued in `ops.pipeline_alerts`.
   Roll out the alert lease migration and the Edge Function together, between scheduled
   flushes. The updated function sends the claim token when marking delivery.
4. After the new workflows are on `main` (`repository_dispatch` only fires there):
   `update ops.pipeline_config set enabled = true;`

## Manual runs and recovery

- Re-run a day: Actions → SOT Own/Competitor Daily Pipeline → Run workflow, `stage=full`
  (or `sync_export` if the refresh already happened), optional `run_date`, and
  `force_reingest` to overwrite an existing ingestion.
- Check scheduler state: `select * from ops.pipeline_stage_runs where run_date = current_date order by created_at;`
  and `select * from ops.pipeline_dispatches where run_date = current_date;`
- Pause automation: `update ops.pipeline_config set enabled = false;` (the GitHub fallback crons still run).
- The old per-stage workflows (`sot_daily_playlist_refresh.yml`, `sot_daily_dashboard_sync.yml`,
  `sot_daily_export.yml` and the competitor equivalents) are manual-only and share the new
  pipelines' concurrency groups. The old export's sync gate looks for runs of the old
  dashboard-sync workflow, so run the old ones in order or use the new pipeline instead.
  The old ingestion watchdog workflows are manual-only; the database deadline check replaces them.

## artist.tools second source and stale fallback

The own-export dispatch starts the stale fixer only for an export dated UTC today.
Successful historical manual re-ingestions do not dispatch today's repair jobs.

Artist Tools Daily is dispatched by `RapidAPI Stale Track Fix` on any completion (the stale fix is started by the own pipeline after a real ingest)
and by pg_cron (`streambase-artist-tools-daily`, 16:17 UTC / 20:17 Dubai) through `ops.dispatch_workflow`; it has no GitHub `schedule:`. It records own-catalog
cumulative counts even
for tracks RapidAPI fixed, then repairs remaining stale tracks without replacing
existing overrides. It retains the fewer-than-500 safety boundary. Only Supabase
URL/service-role secrets are needed; rotating OAuth tokens live in a private table.
The cron and optional 19:00-local Windows fallback skip a successful UTC-date run
only if it started at or after 15:00 UTC (`--observe-after-hour`, default 15).
Early dispatches still add and observe, but defer new artist.tools repair overrides
with `repair_deferred` in the summary; the later dispatch refreshes that date's
observations without lowering stored cumulative counts. All attempts share the
date's `--max-adds` allowance and retain total additions in `added_count`.
The service-role-only `public.artist_tools_vs_sot_daily` view compares the last
60 days with raw SpotOnTrack on the same and previous dates, including read times
and a fixed 15:00 UTC `late_read` flag (migration `20261126160504`, applied separately).
See [authorization, limits, comparisons and setup](ARTIST-TOOLS-SOURCE.md).

The 16:17 UTC database dispatch and the optional PC task remain as fallbacks.

## Stale-track repair: first pass, second look, consolidation

1. **First pass** (`scripts/rapidapi_stale_fix.py`, started by the own pipeline after a real ingest) fixes tracks of
   today's `individual_tracks_stale` warning from the free providers in priority order: the Spotify web player first
   (`scripts/spotify_web_playcount.py`, the in-app play count, no key or quota; matched 120/120 stored cumulatives on
   2026-11-04; `STALE_FIX_WEB_PLAYER=false` turns it off, repo variable `PLAYCOUNT_QUERY_HASH` fixes a rotated query
   hash), then Beat Analytics, Music Metrics, MusicAnalytics, CheckLeakedCC inside their daily/monthly caps.
   Monthly reservations count the entire UTC calendar month, including calls already recorded for a later day. Every
   source goes through the same plausibility checks; a web-player error or reject falls through to the next provider.
2. **Second look** (`SECOND_LOOK=true`, dispatched at 17:30 UTC) re-checks only tracks that are still stale (today's
   effective value not above yesterday's) and have no override. Notes carry `; second-look`. It sends no
   "incomplete" email and does not chain to artist.tools (that has its own 16:17 UTC dispatch).
3. **Best of all sources** (`scripts/stream_consolidation.py`): candidates are the provider values plus the artist.tools
   observation already stored for the day. A candidate must be above the stored value, at least the previous day's
   effective value, and at most previous day + 5 x the track's typical daily gain (mean of positive gains over the
   trailing 7 days, minimum allowance 1,000 streams/day, times `1 + days already flat`). The highest plausible value
   wins; the note records provenance (`stale-fix: <source> auto[; second-look][; best-of=A:v,B:v]`). Rejects are
   logged in `public.stream_consolidation_rejects`. A date/ISRC that already has any override (manual, interpolation,
   artist.tools) is never touched, and values are never lowered.
4. **Source quality**: `public.stream_source_quality_daily` (per source and day: attempts, fixes, rejects, plus
   `checked`/`in_range` = fixes that fall between the previous day and SpotOnTrack's raw next-day value, refreshed by
   `streambase-source-quality`). Shown on Health as "Source quality (30 days)", next to "Today's pipeline"
   (`public.health_pipeline_today`, service-role only). Both RPCs are read server-side by the web app.

## Incremental dashboard sync

Both sync workflows restore the latest state under separate cache prefixes:
`sot-sync-state-own-` / `sot-sync-state-competitor-`. They pass
`--state-file .sync-state/own.json` / `--state-file .sync-state/competitor.json` and
provide Spotify client credentials and Supabase service-role credentials from the
existing repository secrets. A missing cache leaves the script to initialize its
state. Each run saves state after sync with an `always()` condition, including
partial progress on failure, under a key ending in its `github.run_id`.
See [saving caches after failures](https://github.com/actions/cache/tree/main/save#always-save-cache).

The sync script supports `--state-file` and `--full`. The workflow adds
`--full` on Sundays UTC or when its manual boolean input `full_sync` is true.
Other days use the script's incremental behavior. Cache entries are immutable;
rerunning the same run ID can restore its existing entry but cannot overwrite it.

## Other scheduled workflows

These scheduled workflows run independently of the SpotOnTrack completion chains:

- Spotify enrichment runs at 10:29 UTC (14:29 Dubai) on odd UTC calendar days; competitor enrichment runs at 11:09 UTC (15:09 Dubai) on even UTC calendar days (still GitHub `schedule:` triggers, so they can start late).
- Spotify Takedown Watch (20:00 UTC), Spotify Playlist Watch Daily (14:00 UTC, 18:00 Abu Dhabi) and the artist image refresh (first Friday, 15:00 UTC) are dispatched by the database; see the table under "Other scheduled jobs" below. They have no GitHub `schedule:` trigger.
- Pipeline Quality CI runs on matching pull requests and pushes to `main`; it has no cron.

## Watchdogs

The own and competitor ingestion watchdog workflows are manual-only; they do not
run on daily schedules. The Supabase database scheduler checks ingestion status
and sends the 17:30 UTC deadline email when a successful run is missing. The
manual workflows remain available for diagnosis. They normalize list, object,
empty, malformed, and error responses before reporting ingestion status; unknown
stale counts are informational.

## Other scheduled jobs (database-dispatched, since 2026-10-12)

GitHub's own `schedule:` triggers ran 6–8 hours late, so these workflows are started by pg_cron through
`ops.dispatch_workflow(<file>)` (GitHub `workflow_dispatch`, same vault token as the pipeline). Times are UTC.

| Job | pg_cron name | When |
|---|---|---|
| `spotify_takedown_watch.yml` | `streambase-takedown-watch` | 20:00 daily (00:00 Dubai) |
| `spotify_market_availability_daily.yml` | `streambase-market-availability` | 21:00 daily (01:00 Dubai) |
| `artist_tools_daily.yml` | `streambase-artist-tools-daily` | 16:17 daily |
| `spotify_playlist_watch_daily.yml` | `streambase-playlist-watch` | 14:00 daily (18:00 Abu Dhabi) |
| `spotify_artist_image_refresh.yml` | `streambase-artist-image-refresh` | 15:00 on the first Friday of the month |
| `rapidapi_stale_fix.yml` with `second_look=true` | `streambase-stale-second-look` | 17:30 daily |
| `public.refresh_stream_source_quality(30)` (SQL only) | `streambase-source-quality` | 19:00 daily |
| `competitor.` / `public.ensure_track_daily_streams_partitions(12)` (SQL only) | `streambase-ensure-stream-partitions` | 03:20 on the 15th: keeps daily stream partitions 12 months ahead (added 01 Dec 2026 after competitor ingest failed with "no partition found"; new competitor partitions get RLS enabled) |
| `competitor.refresh_release_week_summary_cache()` (SQL only) | `streambase-competitor-release-week-cache` | Hourly at :50: precomputes Home "Change by release week" vs Competitors for the latest competitor date (added 03 Dec 2026; the live query took ~5 s and the paged route hit the 8 s API timeout) |

`ops.check_workflow_dispatches()` (every 15 min) records GitHub's reply in `ops.workflow_dispatches` and emails
once per workflow per day if GitHub did not answer 204. `ops.check_db_size()` (04:00 daily) emails at most
weekly while the database is above 450 MB (Free plan limit 500 MB). Manual runs: GitHub Actions → Run workflow,
or `select ops.dispatch_workflow('<file>.yml', '{"input":"value"}');`.

## Daily Spotify territory availability scan

`spotify_market_availability_daily.yml` (own catalog only) records, per track, the Spotify territories (markets) where it is **not** playable. It is dispatched by pg_cron (`streambase-market-availability`, `0 21 * * *`, daily; rescheduled by `20261107090000_reschedule_market_availability_daily.sql` and re-pointed at this file name by `20261108100000_rename_market_availability_workflow_daily.sql`) through `ops.dispatch_workflow`, has its own concurrency group (`spotify-market-availability`) and a 45 minute timeout.

Only a successful whole-catalog scan updates `public.spotify_market_scan_status.completed_at`. Release-day `--new-only` checks and manual subset scans do not refresh the nightly scan health clock.

**Apply `supabase/migrations/20261106233500_add_spotify_market_availability.sql` before the first run.** It creates `public.spotify_track_market_availability` (latest result per ISRC) and `public.spotify_track_market_events` (`lost`/`gained` per market, with `notified_at`), both backend-only with RLS and service-role grants, and schedules the cron job. Candidates reuse `public.spotify_availability_candidates()`. Tracks the takedown watch currently marks unavailable (`public.spotify_track_availability.status = 'unavailable'`) are skipped; their existing rows stay untouched and they are scanned again once the watch sees them back. **Apply `supabase/migrations/20261108100000_rename_market_availability_workflow_daily.sql` in the same deploy as the workflow rename** (the cron job dispatches the file by name), and `20261108110000_add_territory_scan_coverage.sql` for the Health coverage numbers.

**Release-day check.** The workflow also has a `--new-only` mode (`mode: new-only` input). It runs automatically through a `workflow_run` trigger when `SOT Own Daily Pipeline` or `Spotify enrichment` completes successfully, shares the concurrency group with the nightly run, and scans only catalog tracks that have no territory row yet (never taken-down ones), capped at 100 requests. A track is "new" when its `tracks.created_at` is within the last 14 days and it has no row: its first scan is NOT silent, so every missing territory becomes a `lost` event and is emailed. Older tracks without a row (the initial bulk seed) are still seeded silently by the nightly run, and an import of more than 100 new tracks at once is treated as a bulk seed. A new track whose result is uncertain (errors, unverified markets) is not written and is retried on the next run. When nothing is new the run exits without calling Spotify.

1. Universe (1 request): the `available_markets` of track `0VjIjW4GlUZAMYd2vXMi3b` minus `XK` (Spotify answers `market=XK` with HTTP 400). Fewer than 150 markets aborts the run with nothing written.
2. Spotify enforces a per-app quota (a per-market sweep of ~11.7k requests hit `QUOTA_EXCEEDED` with a ~19 hour `Retry-After`, blocking the takedown watch too), so the scan uses a few hundred requests:
   - **List pass** (~64 requests): `GET /v1/tracks?ids=<50>` with no market returns `available_markets` per stored id.
   - **Resolve pass**, only for tracks whose list is empty (stale relinked copies): `GET /v1/tracks?ids=<50>&market=US`, then GB, then DE for the remainder. A playable entry with a different id (or `linked_from`) is the current copy; one more list call gets its markets, unioned with the stored id's. Tracks still unresolved are recorded as unavailable everywhere with reason `not_found`, without per-market calls.
   - **Verify pass**: for each market outside a track's union, tracks are grouped by market and `GET /v1/tracks?ids=<50>&market=M` confirms it (`is_playable` true means another copy plays there; otherwise `restrictions.reason` or `none`). `--max-verify-requests` (default 400) caps this; markets with the most tracks are verified first and the rest are recorded from the list with reason `unverified` (these never create events and keep their previous state when a row exists).
   - Batch endpoint 403/404 falls back to single-track calls, which the request budget will stop.
3. Rows are upserted by ISRC; `markets_changed_at` moves only when the unavailable set changes. `lost`/`gained` events are inserted only for tracks that already had a row, so the first scan seeds silently. Both `lost` and `gained` events are emailed in ONE email per run (sections Lost and Regained; subject like `[StreamBase] Territories: 2 tracks lost, 1 regained availability`), then `--ack-notifications` sets `notified_at`. New tracks (see Release-day check) also produce `lost` events on their first row.
4. Safety valves (nonzero exit, nothing written, failure email): more than 20% of (track, market) checks missing or errored, or more than 10% of tracks newly losing 10 or more markets. `--skip-safety-valve` / the `skip_safety_valve` input overrides after manual confirmation. A candidate-count guard (< 50% of stored rows) cannot be skipped.
5. Budget: `--max-requests` (default 1000) counts every Spotify call, retries and token calls included; exceeding it aborts with exit 6 and nothing written. Requests used are printed and shown in the step summary. Default throttle is 0.5 s per request. A 429 with `Retry-After` over 120 s aborts the run (nothing written). The workflow timeout is 45 minutes.

Local usage: `python scripts/scan_spotify_market_availability.py --dry-run --artist NAME --report-csv out.csv` (also `--isrc X` repeatable, `--limit N`, `--lookback-days`, `--max-requests`, `--max-verify-requests`). The web app reads the tables through `web/src/lib/health/spotifyMarketAvailability.ts` (one cached loader: restricted tracks plus each track's Distro playlist, latest daily streams from the last 7 days of the effective view, and the last 30 days of `spotify_track_market_events`; Health "Territories", Home "Territories", Catalog badge).
