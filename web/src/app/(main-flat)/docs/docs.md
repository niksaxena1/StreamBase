# StreamBase `/docs`

> **Where to edit this document**
>
> - `web/src/app/(main-flat)/docs/docs.md`
> - Renderer/UI: `web/src/app/(main-flat)/docs/page.tsx` + `DocsClient.tsx`

This page is the canonical, **human-first** description of how StreamBase works end-to-end (pipeline, UI, data model, operations).

If you’re looking for “how do I use the app?” start with **Quick “How do I…?”** and **What each page does**.
The **SAI / chatbot** sections are optional and live near the bottom.

---

## Part 1: Using StreamBase

This part explains what the app is, what each page is for, and how to do common tasks.

## What is StreamBase?

StreamBase is a **daily ingestion + analytics app** for SpotOnTrack exports: it turns CSV snapshots into a queryable Postgres dataset and a web UI for tracking your catalog and playlists over time.

What you use it for:

- **Catalog analytics**: track/artist performance (streams + estimated revenue) and drilldowns.
- **Operational playlists**: membership history (added/removed) + performance trends.
- **Health & anomalies**: detect bad/missing exports, catalog drift, missing enrichment, and other “something broke” signals.

Where the main pieces live in this repo:

- **Automation scripts** (export/sync/ingest/enrich): `scripts/`
- **Database migrations + RPCs** (apply via Supabase MCP or CLI): `supabase/migrations/` (unique UTC timestamp, then descriptive name; see `supabase/README.md` for history reconciliation)
- **Web app** (Next.js App Router): `web/`

---

## What each page does (and everything you can do on it)

### Login (`/login`)

- Purpose: authenticate via Supabase Auth.
- What you can do:
  - Sign in with email/password
  - Redirect back to the originally requested page via `?next=...`

Files:

- `web/src/app/(auth)/login/page.tsx`
- `web/src/app/(auth)/login/ui.tsx`

### Home (`/`)

- Purpose: high-level overview of “All / Releases / Ext”.
- What you can do:
  - Toggle scope: `all_catalog` / `releases` / `ext`
  - Toggle range: 30 / 90 / 365 days
  - In All Catalog, enable **Archived history** to include the recovered 2023–2025 Grafana series (up to 1200 days)
  - View quick KPIs and charts

**Change by release week** compares the latest seven data days with the preceding seven for the own catalog. Expand a release cohort to see its tracks; recent releases are grouped Friday–Thursday, then older releases by month or year. Counter resets are excluded and listed below the table. Admins and users with competitor access get an **Ours | vs Competitors** toggle: it adds **Competitors** (the median of each competitor's own % change for releases in the same range, with how many competitors released then) and **Vs comps** (our % minus that median, in points). Open a week and pick **Competitors** to see each competitor's totals; click one for its most affected tracks (top 100 drops). Competitor numbers come only from the competitor schema and use the same 7-day windows.

**Territories** (own catalog, admins) is a collapsed section near the bottom of Home listing tracks that are not playable on Spotify in some or all territories. A strip at the top shows each affected territory and how many tracks it blocks (major markets such as US, GB, DE, BR, MX, IN are highlighted); below it, tracks unavailable everywhere come first, then tracks missing some territories, biggest tracks (latest daily streams) first, each with the missing territories (hover for the name and reason), its daily streams and a "Live in 179/183" coverage bar. A small switch changes the list to **By distributor** (one expandable card per distributor, such as "Masafy LANDR · 7 tracks · missing BR IN MX PK"); the choice is remembered in your browser. A **Recent changes** list shows the last 30 days ("07 Nov 2026 · Saxena – Dance Monkey · lost CA", lost in red, regained in green). The green icon opens the track on Spotify; the title opens it in Catalog. It is hidden until the first scan and when nothing is restricted. See **Daily territory availability** in Part 2.

Data:

- `playlist_daily_stats` (cached, live/default)
- `legacy_catalog_daily_stats` (in-database table, service-role only, cached, only when Archived history is enabled). Holds the recovered 2023-07-08..2025-12-22 catalog daily totals (863 days). Days with partial or low track coverage have no daily net; counter resets are excluded from the daily net.
- Per-track history for 2023-07..2025-12 now lives in the stream tiers (compact `track_streams_monthly`, then the R2 archive) behind the same `*_effective` views, so track charts can go back to 2023. Between 22 Dec 2025 and 24 Jan 2026 there is no data (no snapshots exist for it), so cumulative lines show a step across that gap and there is no daily delta for it.

File:

- `web/src/app/(main-flat)/page.tsx`

### Catalog (`/catalog`)

- Purpose: artist-first catalog analytics with optional track drilldown.
- What you can do:
  - Select an artist
  - Select a track within that artist
  - Switch metrics (streams vs revenue; track panels stay streams/revenue)
  - Download CSVs (charts + top track tables)
  - Change time range (30/90/365)

Important semantics:

- Artist series and “top tracks” are computed in Postgres RPCs.
- Track daily values are derived from cumulative snapshots. A daily gain is unknown when the prior day's snapshot is missing; a measured zero baseline remains valid. Catalog date ranges include both selected dates, and ranked track tables page through the full result.

Implementation pointers:

- Page (server): `web/src/app/(main-flat)/catalog/page.tsx`
- UI (client): `web/src/app/(main-flat)/catalog/CatalogPageClient.tsx`
- RPCs: `supabase/migrations/20260130192235_add_catalog_artist_aggregate_rpcs.sql`, `supabase/migrations/20261212203943_catalog_rankings_keep_unknown_and_full_order.sql`

Also note:

- `/artists/<spotify_artist_id>` redirects to `/catalog?artist_id=<spotify_artist_id>`
- `/tracks/<ISRC>` redirects to `/catalog?isrc=<ISRC>`

### Playlists (`/playlists`)

- Purpose: playlist performance + membership drilldowns over time.
- What you can do:
  - Select a playlist
  - Change time range
  - View “top tracks” in the playlist
  - View “added” and “removed” tracks (membership changes)
  - Open playlist on Spotify (if enriched with Spotify playlist id)

Implementation pointers:

- Page: `web/src/app/(main-flat)/playlists/page.tsx`
- Fast tables RPCs: `supabase/migrations/20260130200845_add_playlists_fast_tables_rpcs.sql`

### Network (`/network`)

Shows how artists connect through tracks in the selected catalog or playlist scope. Choose the full catalog, one playlist, or a custom playlist scope; filter the graph by region, primary credits, co-artist count, track count, or advanced artist conditions. You can scale nodes by track count, show artist images, switch to a table, inspect artist details, and export the current artist view to Excel.

- Explore artist collaborations in the selected own-catalog or competitor playlist scope. Table figures, stream filters, selection totals, and exports use the same label and playlist rules as the graph. The all-competitors view shows label overlap.
- Region selection totals and the track list support up to 12,000 artists. The selection CSV includes all scoped tracks after their details load.
- **Size by streams** is on by default. Artist radii use a clamped square-root scale of available daily streams; edge widths use the combined daily streams of unique shared ISRCs. Daily streams come from the latest two effective cumulative snapshots in the selected schema. Missing metrics keep the existing default size. Turn the toggle off for uniform sizes, or use the existing **Scale by tracks** control.
- **Colour by cluster** is off by default. Detection starts on first enable, runs in short client-side chunks, and caches completed results by graph topology. Weighted, deterministic label propagation groups artists by shared-track count. The eight largest communities by daily streams have distinct muted colours; other communities share an “other” tone, and singletons are neutral grey. The **Clusters** panel lists communities with at least two artists, showing their leading artist, artist count and summed daily streams, sorted by streams. Click a cluster to highlight and zoom to it; with images enabled, cluster colours appear on artwork rings.
- The time slider starts at **All time**. Choose a date to include collaborations whose earliest shared track appeared by then, using release date with first-seen fallback. Undated collaborations remain visible only in All time. **Highlight last 30 days** brightens collaborations first appearing during the thirty UTC dates ending today and dims the rest.
- Sizing, cluster colouring, the date cutoff and recent highlighting are saved in the URL. Known zero and unavailable daily streams share the same minimum visible radius. Slider dragging filters edges without recalculating the layout; artists without visible edges under a date cutoff are dimmed in place. Existing filters, selection, track modals and exports remain available; collaboration counts and exports follow the date cutoff.

### Competitors (`/competitors`)

Admin-only workspace for the separate competitor dataset. Its tabs show an overview, label comparisons, track movement, catalog intelligence, and data health. Compare selected labels, inspect gainers/losers and catalog adds/removals, and review overlaps and ingestion warnings. **Add competitor** creates a label and its first playlist; a label can have more playlists managed by the pipeline configuration.

On the Compare tab, the comparison chart has a **Daily | MA7 | Weekly** toggle (MA7 is the default and is remembered in this browser). MA7 smooths each label with its trailing 7-day average of daily streams; Weekly sums each Monday–Sunday week and hides the current week until it is complete. **MA7 week on week** lists each label's latest 7-day average against the 7 days before, with the change, the % and how far each competitor is from Own Catalog in points. The benchmark chart has an **MA7** chip that applies the same smoothing, and Indexed 100 now starts from the first seven days shown.

### Collectors (`/collectors`)

Collectors are **groups of playlists** (think “collection buckets”) based on the `playlists.collector` column.

- Purpose:
  - Compare collectors to each other (daily revenue/streams/tracks)
  - Drill into a single collector’s series
  - See top playlists within that collector for the latest day
- What you can do:
  - Select a collector (`A`, `K`, `N`, `PL`, `TG`, `NL`)
  - Change date range (30/90/365) or pick a custom date range
  - Toggle metric: Revenue / Streams / Tracks
  - Download CSVs (daily/cumulative charts + monthly aggregation)
  - Switch daily streams between **Net** (default) and **Organic** in the header (`?basis=organic`, remembered per browser)

Net vs Organic daily streams:

- **Net** (`daily_streams_net`) = today's playlist total minus yesterday's. When tracks move between collectors, their whole lifetime count moves too, so the losing collector shows a huge negative day and the gaining one a huge positive day.
- **Organic** (`daily_streams_organic`) = growth only from tracks in the playlist on both days, each with a stream count above 0 on both days. Tracks that joined, left, lack a row, or report 0 (takedowns) add nothing. On days without moves the two are equal.
- Computed once per date by `spotibase_recompute_playlist_daily_stats` and stored (so pages never re-read old per-track history). Backfilled from 24 Jan 2026. Migrations: `20261116211348_add_playlist_daily_streams_organic.sql`, `20261116211705_organic_streams_skip_zero_rows.sql`, `20261116212000_add_organic_to_entity_collector_views.sql`.

Data sources:

- `playlists.collector` (assignment of playlists to collectors)
- `collector_daily_agg` (time series aggregate table)
- `collector_daily_compare` (compare view/table for the latest day)
- Optional Settings toggle: `collector_entity_playlist_stats_enabled` switches TG to `tg_total` and PL to `p_total` using `collector_daily_agg_entity_playlists`, `collector_daily_compare_entity_playlists`, and scoped collector RPCs.
- `playlist_daily_stats` (top playlists within the selected collector for the latest date)

Where those collector tables come from:

- `supabase/migrations/20260126181735_add_collectors_aggregate_views.sql` creates the views:
  - `collector_daily_agg`
  - `collector_daily_compare`

Files:

- `web/src/app/(main-flat)/collectors/page.tsx`
- `web/src/app/(main-flat)/collectors/CollectorsClient.tsx`

### Playlist Watch (`/playlist-watch`)

Tracks daily Spotify follower counts for watched playlists. Search and sort the list, filter active playlists/favorites/archived items, open follower history, and view playlist owner details. You can add one or more Spotify playlist URLs, URIs, or IDs; mark favorites; archive or restore playlists; and manage follower alert rules and their alert history. Archived playlists keep their saved history but are not checked by the daily follower job.

**Collections** group watched playlists, for example "Ads · Account A", "Ads · Account B" and "Others", so you can compare follower growth day by day. Collections are shared by everyone who can use Playlist Watch, and a playlist can be in several collections.

- Chips above the list switch between **All**, each collection that has at least one non-archived playlist (empty collections are hidden; the count is shown) and **Unassigned** (shown when some playlist is in no collection). The choice is kept in the URL as `?collection=<id|all|unassigned>`, and also filters the playlist table.
- Under the chips, the **All / Live / Stopped** switch (with counts) filters by ad status and is kept in the URL as `?status=all|live|stopped`. **Live** means an ad currently promotes the playlist; **Stopped** means its ads ended. Status belongs to a playlist inside one collection; under the **All** chip a playlist is Live if it is live in any collection, otherwise Stopped if it is stopped in any. Playlists with no status only show under All. The switch is hidden for Unassigned. Totals, chart, compare table and the playlist table all follow the chip and the switch.
- **Growing without ads** (Stopped view): the playlist table sorts by 7-day change (highest first) until you pick a column yourself, an extra tile counts stopped playlists with a positive 7-day change and sums their gain, and each row says "Stopped since <date>". 7D and 30D changes show percent growth in every view, for example `+412 (+1.2%)` (change divided by followers at the start of the window; left out when that base is zero or negative).
- For the selected chip, a strip shows playlists, combined followers, gained today (latest snapshot date vs the previous one), 7 days and 30 days. "—" means there is not enough history yet; positive is green and negative red. A chart plots the combined followers or the daily gain (click the chart title to switch).
- The combined chart only includes days where every tracked member playlist has a snapshot, and a playlist added mid-range joins from its first day without counting as growth. Archived playlists are left out of collection totals.
- With two or more collections, **Compare collections** lists playlists, followers, today, 7d and 30d side by side.
- Use the **Collections** button to create, rename, recolor, reorder and delete collections (deleting never removes playlists). On a playlist row, the folder button adds or removes that playlist and, for each collection it is in, sets its ad status to None, Live or Stopped; with rows selected, **Collections** in the action bar does it in bulk. The daily ads job sets statuses through the API (`PUT /api/playlist-watch/collections/<id>` with `status`, see `docs/PLAYLIST-WATCH-OPERATIONS.md`).

Implementation: `web/src/app/(main-flat)/playlist-watch/collectionsModel.ts` (pure calculations, tested), `CollectionsSection.tsx`, `CollectionsDialogs.tsx`, API in `web/src/app/api/playlist-watch/collections/`, tables in `supabase/migrations/20261028032632_playlist_watch_collections.sql` and ad status in `supabase/migrations/20261102144740_playlist_watch_collection_ad_status.sql`.

### Health (`/health`)

- Purpose:
  - Show ingestion runs (last ~30)
  - Show warnings for selected date (critical/warn/info)
  - Provide drilldowns to understand exactly what broke and how to fix it
- What you can do:
  - Filter warnings by severity and playlist
  - Expand warnings to see impacted tracks (for supported warning types)
  - Export “missing catalog tracks” list
  - Download raw export CSVs for the selected run date

On Health, expand **Events** below warning history for a newest-first timeline of discoveries, playlist changes, stream repairs, ingestion runs, and large daily movements. Choose 7, 30, or 90 days and filter by type. Own-catalog Events also include Spotify takedowns/restorations, including suppressed alerts marked “already dead in StreamBase.” Removals occur the day after the last active membership day. Snapshot events show data dates; ingestion dates are marked `run`. Streams lag SpotOnTrack by about two days. Movement comparisons use seven prior complete days and require at least 90% paired-track coverage; less complete days show **Partial data** instead of a movement alert.

**Territories** (below Spotify availability) lists every own-catalog track that is not playable on Spotify in at least one territory, with the same territory strip, names and coverage bars as Home. Reasons other than the usual distributor territory setting (`market`) are shown under the ISRC. The selected track in **Catalog** also shows a badge: green "Live in all 183 territories" or red "Not on Spotify in Brazil, India, Mexico, Pakistan 179/183".

Core warning types you’ll see:

| Code | What it means | Typical fix |
|---|---|---|
| `missing_export` | Expected daily CSV not present | Fix exporter / SpotOnTrack dashboard config |
| `zero_row_export` | CSV exists but has 0 rows | Investigate export failure or wrong dashboard |
| `min_rows_failed` | Safety: export too small, ingestion aborted | Increase dashboard stability / adjust `min_rows` after verifying reality |
| `track_count_swing` | Track count changed too much vs yesterday | Expand to see added/removed; validate export integrity |
| `track_count_swing_hard_fail` | Safety: huge catalog swing, ingestion aborted | Almost always partial export; fix exporter |
| `non_catalog_tracks_present` | Playlist contains tracks not in catalog snapshot that day | Add exclusions if intentional or fix catalog export/enrichment |
| `tracks_missing_enrichment` | Tracks missing Spotify enrichment (`spotify_artist_ids` is null) | Run enrichment workflow to populate metadata |

Implementation pointers:

- Page: `web/src/app/(main-flat)/health/page.tsx`
- Expandable row UI: `web/src/components/health/WarningRow.tsx`
- Health summary API (polling): `web/src/app/api/health-summary/route.ts`
- Health RPCs:
  - `supabase/migrations/20260130200843_add_health_missing_catalog_rpcs.sql`
  - `supabase/migrations/20260130200844_add_health_track_count_swing_rpc.sql`
  - `supabase/migrations/20260130225814_add_health_missing_enrichment_tracks_rpc.sql`
  - `supabase/migrations/20260207214054_add_health_entity_distro_drift_rpc.sql`
  - `supabase/migrations/20260209020325_add_health_distro_overlap_rpc.sql`

### Settings (`/settings`)

- Purpose: operational controls, user preferences, and data repair tools.
- What you can do:
  - **Health exclusions**: add/remove track exclusions for `non_catalog_tracks_present` and `tracks_missing_enrichment` warnings
  - **Manual stream overrides**: repair missing/incorrect SpotOnTrack snapshots for specific (run date, ISRC) with an audit note
  - **Payout rate**: configure the USD-per-1000-streams rate used for revenue estimates across the app
  - **Currency display**: choose how revenue numbers are formatted
  - **Collector stats scope**: optionally use `TG Total` / `P Total` entity playlists for TG and PL collector stats
  - **Chart preferences**: week highlight day, chart start date, y-axis zoom behavior
  - **Home dashboard filters**: toggle which scopes/sections appear on the Home page
  - **SAI toggle**: enable/disable the AI assistant chat widget

Files:

- `web/src/app/(main-flat)/settings/page.tsx`
- `web/src/app/(main-flat)/settings/TrackExclusionForm.tsx`
- `web/src/app/(main-flat)/settings/ManualStreamOverrideForm.tsx`

DB setup:

- Apply `supabase/migrations/20260131022936_add_user_settings_table.sql` (creates `user_settings` for per-user preferences)
- Apply `supabase/migrations/20260521004156_add_collector_entity_playlist_stats_setting.sql` (adds the TG/PL entity-playlist collector stats toggle and scoped SQL objects)
- Apply `supabase/migrations/20260201152444_add_track_daily_stream_overrides.sql` (creates `track_daily_stream_overrides` + effective views + recompute RPC)
- Apply `supabase/migrations/20260201152445_adopt_track_daily_streams_effective.sql` (updates key RPCs to read the effective stream snapshots)

### Catalog Config (`/catalog/config`)

- Purpose: admin view of all artists and tracks in the system with stats.
- What you can do:
  - Browse all artists (with track counts and stream totals)
  - Browse all tracks (with total/daily streams)
  - Search/filter within each list

Files:

- `web/src/app/(main-flat)/catalog/config/page.tsx`

### Playlists Config (`/playlists/config`)

- Purpose: admin view of all playlists with operational metadata.
- What you can do:
  - See all playlists with track counts, streams, and thumbnails
  - Trigger Spotify thumbnail refresh
  - Navigate to per-playlist settings

Files:

- `web/src/app/(main-flat)/playlists/config/page.tsx`

### Playlist Settings (`/playlists/config/settings`)

- Purpose: edit operational metadata for a playlist.
- What you can do:
  - Set/change the **collector** assignment
  - Set/change **playlist type** (Catalog, Label, Entity, Distro)
  - Set/change **entity playlist key** (links a Distro playlist to its Entity)
  - Set/change **Spotify playlist ID** and **display order**

Files:

- `web/src/app/(main-flat)/playlists/config/settings/page.tsx`

### Library (`/library`)

- Purpose: the label's release catalog (one row per release), stored in this project's `catalog` schema, which only the server can read. It is not part of the streaming analytics.
- Access: admins only, for viewing and editing. It only appears in the side nav in own-catalog mode.
- What you can do:
  - Search by artist, title, catalog ID, ISRC, UPC, comments or cover original artist
  - Filter by entity, year, distributor, label / genre, originality, exclusivity, upcoming / released, has master, missing ISRC / UPC, on drive, splice samples and length; sort by release date, artist, title, length or catalog ID
  - Share a view: the filters and the open release are kept in the URL (`?id=TG-00123` opens a release)
  - Export the filtered list to CSV
  - Open a release to see its details, ISRCs / UPCs, files (with Dropbox links and the drive folder path) and change history
  - **Edit** a release. Only the fields you changed are sent. Every edit and every new release is written to the catalog's change log with your email.
  - **Add release** creates a new release (artist, title, entity, optional date and distributor); it gets its catalog ID from the database
  - **Views**: the chips above the filters set the filters in one click: All, Upcoming, Upcoming TG, Released this month, Missing codes (released TG or P release with no ISRC or no UPC) and Unassigned. With nothing in the URL the page shows TG and P releases only, newest first; **All** shows everything. **Save view…** stores the current filters under a name in this browser only (local storage); the × removes it.
  - **List | Schedule**: Schedule groups the filtered releases by release week (Monday to Sunday, named by that week's Friday), from the current week forward. **Show past weeks** adds earlier ones. Each week shows its release count, a count per entity and a load bar scaled to the busiest week shown; weeks with no releases between two dated ones say "No releases", and weeks above 14 releases are marked "Busy". Releases with no date are listed last. Search and filters apply here too (`?view=schedule`).
  - **Streams**: the list has a cover thumbnail, total streams and last-7-day streams (both sortable). Open a release for larger cover art, the figures, an Open in Spotify link, a link to the track's analytics page and a daily-streams chart for 30, 90 or 365 days. Streams come from the primary ISRC and are cached for an hour; if they can't be loaded the columns show "—". The CSV export adds `total_streams`, `streams_7d` and `album_image_url`.
  - **Needs attention**: a collapsible panel (open or closed state is remembered in this browser) counting releases that need work: released without an M master, released without an ISRC or UPC (TG and P), TG with no signed contract on the drive, upcoming TG with no drive folder, and no entity assigned. Rules with no matches are hidden. Clicking one filters the list to exactly those releases (`?attention=…`) and can be combined with search.
  - **Bulk edit**: tick rows in the List (shift-click selects a range; the header box selects everything currently shown). A bar offers Entity, Distributor, Label / Genre, Originality or Exclusivity; the change is confirmed first, then applied to every selected release in batches of 500, each release getting its own change-log entry with your email. ISRC and UPC can't be bulk edited. Selection only keeps rows that are still shown.

Files:

- `web/src/app/(main-flat)/library/page.tsx`
- `web/src/app/(main-flat)/library/library.actions.ts`
- `supabase/migrations/20261012180100_catalog_streams_attention_bulk_edit.sql` (`catalog.track_streams`, `track_stream_series`, `bulk_update_tracks`, `has_signed_contract` on the overview)
- `web/src/lib/library/` (loaders and pure helpers)
- `web/src/lib/supabase/catalogService.ts`

---

## Quick “How do I…?” (user cookbook)

### Search for a track / artist / playlist

- Use the **search bar in the top header** (visible on most pages).
- Type at least 2 characters.
- Click result behavior:
  - **Track** → opens `/catalog?isrc=<ISRC>` (and may include `artist_id` if known)
  - **Artist** → opens `/catalog?artist_id=<spotify_artist_id>`
  - **Playlist** → opens `/playlists?playlist_key=<playlist_key>`
- The small number shown at the right of each result is the **latest total streams** for that entity (see `/api/search-stats`).

Implementation pointers:

- Search UI: `web/src/components/shell/SearchBar.tsx`
- Search API: `web/src/app/api/search/route.ts` (uses Postgres RPC `search_all`)
- Competitor Mode uses the separate `competitor` schema plus a user setting named `dataset_mode`; when active, search and supported analytics surfaces read competitor data instead of own-catalog data.
- `/competitors` is the competitive-intelligence cockpit (label comparison chart/table, cross-label movers, catalog churn, overlap matrix). It is intentionally hidden outside Competitor Mode. Pipeline health lives on `/health`.
- Hover stats API: `web/src/app/api/search-stats/route.ts`

### View an artist’s total streams

You have 2 “truthy” ways to do this:

- **From Catalog**:
  - Open `/catalog?artist_id=<spotify_artist_id>`
  - The “cumulative” chart represents **total streams across all tracks for that artist**, per day (summed from per-track snapshots).
- **From Search hover stats**:
  - Search an artist
  - Hover the result; the stat is computed by `artist_total_streams_for_date(artist_id, latest_run_date)`

Implementation pointers:

- Catalog aggregates: `supabase/migrations/20260130192235_add_catalog_artist_aggregate_rpcs.sql`
- Search hover stats: `supabase/migrations/20260130200846_add_search_stats_aggregate_rpcs.sql`

### View a track’s total streams (and daily streams)

- Open `/catalog?isrc=<ISRC>`
- **Total/cumulative** is the snapshot value from `track_daily_streams.streams_cumulative`.
- **Daily** is derived as \( today\_cumulative - yesterday\_cumulative \) (clamped at 0 in some charts).

Shortcut:

- `/tracks/<ISRC>` redirects to `/catalog?isrc=<ISRC>`

### View a playlist’s performance (streams/revenue/track count)

- Open `/playlists`
- Select a playlist (or open directly `/playlists?playlist_key=<playlist_key>`)
- Use the range toggles (30/90/365) to change the time window

What you’re seeing:

- `playlist_daily_stats` supplies totals and daily deltas
- Membership drilldowns come from Postgres RPCs (top/added/removed tracks); removals are evaluated at the displayed snapshot date, including during rollback.

### Download/export data

- Catalog:
  - CSV download buttons on charts
  - Download “Top tracks” tables as CSV
- Collectors:
  - CSV download for charts and monthly aggregation
- Health:
  - Export missing catalog tracks list as CSV (button in the “All Missing Catalog Tracks” section)
  - Download raw export CSV files via signed links

---

## FAQ (common questions)

<!-- tags: faq, glossary -->

### Is a track unique by ISRC?

Yes. In StreamBase, **ISRC is the primary track identity** (`tracks.isrc` and joins to `track_daily_streams.isrc`).

### What is the difference between Spotify track id and ISRC?

- Spotify track id: identifies a specific Spotify track object (can vary by territory/duplicate uploads).
- ISRC: the industry recording identifier; more stable across releases and systems.

StreamBase uses ISRC because SpotOnTrack exports are ISRC-based and it’s the best stable join key.

### How do I see which countries a track is available in on Spotify?

Open the track in **Catalog** (badge under the title), check **Home → Territories**, or **Health → Territories** for the full list of restricted tracks. Data comes from the official Spotify Web API (free), refreshed by the daily territory scan. To check one artist on demand, run the scan with `--artist` (see Part 2, **Daily territory availability**).

### Why do dates look “2 days behind”?

SpotOnTrack has a known lag; UI displays “data date” by shifting run date by `SOT_DATA_LAG_DAYS=2`.

### Why are some daily values zero or missing?

Common causes:

- First day of ingestion (no previous day to diff against)
- Missing export / partial export (check Health)
- Track not present in catalog snapshot for the day (non-catalog track warnings)

---

## Key concepts (glossary)

### Track identity (uniqueness)

- A **track is unique by ISRC** (`tracks.isrc`).
- Implications:
  - Same title across multiple releases: if ISRC matches → treated as the *same track*.
  - Same title but different ISRCs → treated as *different tracks*.

### Playlist identity

- Internal identifier: `playlist_key` (stable string).
- Optional Spotify identifiers are used for enrichment/outbound linking.

### Artist identity

- There is **no dedicated `artists` table** today. Catalog artist series are computed on demand from track snapshots and overrides; the old `artist_daily_stats` summary table is retired and is no longer read or written (`20261011141439_compute_artist_series_on_demand.sql`).
- Artists are derived from arrays on tracks:
  - `tracks.spotify_artist_ids[]`
  - `tracks.spotify_artist_names[]`
- Artist pages and catalog filtering use **Spotify artist ID**.

### Run date vs data date (SpotOnTrack lag)

SpotOnTrack data is delayed. The app standardizes this:

- DB stores **run date** = ingestion snapshot date
- UI often displays **data date** = run date minus `SOT_DATA_LAG_DAYS`

Source of truth:

- `web/src/lib/sotDates.ts` (`SOT_DATA_LAG_DAYS = 2`)

### What is the “all_catalog” playlist?

`all_catalog` is a **virtual, derived playlist** representing your whole catalog set.

- It is computed daily by ingestion as:
  - `all_catalog = releases ∪ ext`
- It is used for:
  - Home “All Catalog” overview
  - “Latest run date” canonical reference in several places
  - A default starting point in playlists and other dashboards

Implementation pointers:

- Ingestion derivation: `scripts/ingest_exports_to_supabase.py`
- Several RPCs treat `all_catalog` as a union playlist (see `supabase/migrations/20260130200845_add_playlists_fast_tables_rpcs.sql` and enrichment/missing tracks RPCs).

---

## Recent app behavior

The date label says **Latest data date**. Hover over it or focus it with the keyboard to see when the next automatic update starts (09:07 Dubai for own catalog; 09:23 Dubai for Competitor Mode).

Daily stream charts have **Full range** and **Typical range** choices. Typical range limits the vertical scale to make ordinary days easier to compare; use Full range to include the largest values. Where the chart remembers a choice, it is saved in this browser.

Recently visited pages can stay in the browser navigation cache for up to three minutes. Successful changes refresh the current page data. A dataset or competitor selection change is synchronized to other open tabs when the app detects it.

Vercel runs the web functions in Mumbai (`bom1`).


## Part 2: Technical reference

This part describes how the system is built, protected, and operated.

## Daily automation schedule

Times are **UTC** with Dubai time (UTC+4). The Supabase database scheduler starts the own-catalog pipeline at 12:00 UTC (16:00 Dubai) and the competitor pipeline at 12:16 UTC. It can retry a failed or stalled stage once and emails an alert when ingestion has not succeeded by 15:30 UTC. GitHub Actions runs the dispatched work; its scheduled fallback runs may start late.

### Own-catalog schedule

| Workflow | Trigger / time (UTC) | Dubai (UTC+4) | What it does |
|---|---|---:|---|
| Spotify Takedown Watch (`spotify_takedown_watch.yml`) | Daily 20:00 (database scheduler) | 00:00 | Checks own-catalog tracks for Spotify availability changes |
| Spotify Territory Availability (`spotify_market_availability_daily.yml`) | Daily 21:00 (database scheduler) | 01:00 | Records which territories each own-catalog track is not playable in on Spotify |
| Own daily pipeline (`sot_own_daily_pipeline.yml`) | Database scheduler dispatch at 12:00; sync + export after refresh succeeds; GitHub fallback cron 16:00 | 16:00 | Refreshes SpotOnTrack playlists, syncs dashboards with `config/playlists.csv`, exports and ingests into Supabase (idempotent) |
| RapidAPI stale-track fix (`rapidapi_stale_fix.yml`) | Dispatched after a successful, current-UTC-date own-catalog export is ingested; daily fallback cron 16:41 | 20:41 | Attempts own-catalog stale-track corrections |
| RapidAPI stale-track second look (`rapidapi_stale_fix.yml`, `second_look=true`) | Database scheduler dispatch 17:30 | 21:30 | Re-checks only tracks that are still stale after the first fix, using the same free providers within their caps |
| Spotify enrichment (`spotify_enrich.yml`) | 10:29 UTC on odd days of the month | 14:29 | Refreshes own playlist thumbnails, then enriches missing track metadata via Spotify |
| Deadline check (Supabase `ops.pipeline_tick`) | 15:30 | 19:30 | Emails if today's own-catalog ingestion has not succeeded |
| Artist Tools Daily (`artist_tools_daily.yml`) | Dispatched whenever RapidAPI stale-fix finishes; daily database dispatch (pg_cron) 16:17 | 20:17 | Records artist counts and repairs remaining stale tracks |
| Spotify artist image cache refresh (`spotify_artist_image_refresh.yml`) | Fridays at 15:00 (database scheduler); runs only when UTC day-of-month is 1–7 | 19:00 | Refreshes cached Spotify artist images once on the month's first Friday; manual dispatch is not date-gated |
| Spotify Playlist Watch Daily (`spotify_playlist_watch_daily.yml`) | Daily 14:00 (database scheduler) | 18:00 | Collects watchlist follower counts and evaluates alert rules |
| Beatport Chart Snapshot (`beatport_chart_snapshot.yml`) | Daily 10:00 (database scheduler) | 14:00 | Snapshots the Beatport Tech House Top 100 for the Charts page (one plain request per day) |
| Pipeline Quality CI (`pipeline_quality.yml`) | Matching pull requests and pushes to `main` that change configured paths; event-triggered, no cron | Event-driven | Runs pipeline tests and workflow lint |

### Competitor Mode schedule

Competitor workflows are intentionally separate from the own-catalog workflows: they use different workflow files, config, concurrency groups, and the `competitor` database schema.

| Workflow | Trigger / time (UTC) | Dubai (UTC+4) | What it does |
|---|---|---:|---|
| Competitor daily pipeline (`sot_competitor_daily_pipeline.yml`) | Database scheduler dispatch at 12:16; sync + export after refresh succeeds; GitHub fallback cron 16:30 | 16:16 | Refreshes competitor playlists, syncs dashboards, exports and ingests into the `competitor` schema |
| Spotify competitor enrichment (`spotify_competitor_enrich.yml`) | 11:09 UTC on even days of the month | 15:09 | Refreshes competitor playlist thumbnails, then enriches competitor tracks with Spotify metadata |
| Deadline check (Supabase `ops.pipeline_tick`) | 15:30 | 19:30 | Emails if today's competitor ingestion has not succeeded |

After a successful current-day own-catalog ingestion, the pipeline starts RapidAPI stale-track repair; that workflow starts Artist Tools Daily when it finishes. Artist Tools Daily also has its own scheduled fallback. See `docs/DAILY-PIPELINE.md` for recovery details.

### Competitor Mode pages

Competitor Mode is a parallel analytics universe, not a merge into your own catalog:

- **Home** — overview for the selected competitor across all of its tracked playlists
- **Playlists** — playlist-level totals plus current tracks; daily per-track deltas appear once at least two snapshots exist
- **Catalog** — competitor artists and tracks
- **Competitors** — competitive-intelligence cockpit: label comparison chart/table, cross-label movers, catalog churn, overlap matrix (pipeline health is on `/health`)
- **Health** — competitor ingestion checks (stale playlists, row mismatches, warnings, missing totals)

The selected competitor is global. One competitor may own multiple playlists, and changing the selector changes supported competitor-aware surfaces across the app.

Adding a competitor (admin): `/competitors`, then **Add competitor** writes `competitor.labels` / `competitor.playlists`, the pipeline config source of truth. Each competitor workflow regenerates `config/competitor_playlists.csv` before reading it, so the next pipeline run picks up the playlist. Manual refresh/sync runs require manually starting the next stage. Blank accents use the canonical palette until an administrator runs artwork accent extraction after Spotify thumbnail enrichment (see `docs/COMPETITOR-MODE-OPERATIONS.md`).

Competitor RPCs used by `/competitors` (schema `competitor`):

- `label_distinct_artist_counts(p_run_date)`
- `label_daily_series(p_start_date, p_end_date)` — per-label chart series (aggregated server-side)
- `label_top_tracks_daily(p_run_date, p_limit, p_direction)` — gainers/losers
- `label_membership_churn(p_window_days, p_as_of)` — catalog adds/removes
- `label_overlap_matrix(p_as_of)` — pairwise shared track counts (Jaccard in RPC; UI shows counts)
- `label_overlap_artist_matrix(p_as_of)` — pairwise shared Spotify artist counts
- `label_overlap_tracks` / `label_overlap_artists` — drill-down for overlap matrix cells

Notes:

- For manual stage-by-stage recovery only, the legacy export workflow has a **sync gate**: it blocks if there is no **successful** Dashboard Sync run for the same UTC date (unless you manually override). The daily pipeline handles these stages itself.
- The export workflow also has an **idempotency pre-check**: if `ingestion_runs` already shows `status=success` for that run date, it exits early unless `force_reingest=true` is set on a manual dispatch.
- There is also a manual-only workflow: `sot_debug_scan_tracks.yml` (use it when a specific dashboard/playlist needs debugging; it uploads screenshots/logs as artifacts). The own and competitor ingestion watchdog workflows are manual-only; the database scheduler sends the daily deadline alert.

Common secrets used by workflows:

- `SOT_EMAIL`, `SOT_PASSWORD` (SpotOnTrack automation)
- `SOT_STORAGE_STATE_B64` (optional login/session state)
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (upload + ingestion)
- `SUPABASE_STORAGE_BUCKET`, `SUPABASE_STORAGE_PREFIX` (optional storage upload)
- `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` (Spotify enrichment/image refresh)
- `NOTIFY_SMTP_PASSWORD` (email notifications on failures/anomalies)

---

## High-level architecture (end-to-end)

### Daily data flow

1) **Export**
   - GitHub Action exports CSVs to `exports/YYYY/MM/DD/<playlist_key>.csv`
2) **Ingest**
   - `scripts/ingest_exports_to_supabase.py` parses CSVs and writes to Supabase via PostgREST using the **service role** key
3) **Serve**
   - Next.js reads from Supabase
   - Heavy computations are done in Postgres via **RPCs** (fast + scalable)
4) **Enrich (Spotify)**
   - Track lookup by ISRC (for missing images)
   - Artist image caching table to avoid repeated Spotify API calls

### Web app layout

- `(auth)` segment: login (`/login`)
- `(main-flat)` segment: primary authenticated app shell + dashboards (`/`, `/catalog`, `/playlists`, `/collectors`, `/health`, `/settings`, `/docs`)
- `(main)` segment: compatibility redirects (e.g. `/tracks/<ISRC>`, `/artists/<spotify_artist_id>`) and legacy entrypoints
- `/api/*`: server-only API routes (Next.js)

---

## Security & access model (how auth + RLS works here)

<!-- tags: security, auth, rls, supabase -->
<!-- sources: web/src/app/(main-flat)/layout.tsx, web/src/lib/supabase/server.ts, web/src/lib/supabase/service.ts, web/src/lib/supabase/client.ts -->

### The 3 Supabase clients (and when to use each)

- `supabaseBrowser()` (`web/src/lib/supabase/client.ts`)
  - Runs in the browser
  - Uses anon key + stores session in cookies/local storage (Supabase SSR helpers)
  - Used for login and client interactions

- `supabaseServer()` (`web/src/lib/supabase/server.ts`)
  - Runs on the Next.js server
  - Uses anon key + **request cookies**
  - Used for session checks, user identity, and any user-scoped reads

- `supabaseService()` (`web/src/lib/supabase/service.ts`)
  - Runs on the Next.js server
  - Uses the **service role key** (bypasses RLS)
  - Used for server-only reads/writes where RLS would be problematic (especially cached analytics)
  - Never shipped to the browser (no `NEXT_PUBLIC_` prefix)

### Why many pages use service role for cached reads

Next.js caching/revalidation can execute without the original request cookies.
If a cached query depends on cookie-auth, revalidation can fail and you’ll serve stale data.

So the pattern in `(main-flat)` pages is:

1) Verify a real session exists (`supabaseServer().auth.getUser()`), otherwise redirect to `/login`
2) Verify admin capability (`sb.rpc("is_admin")`), otherwise redirect away
3) Read analytics using `supabaseService()` + `cachedQuery()`

### Raw analytics tables vs public integration views

Raw own-catalog analytics tables are not a public API surface. Tables such as
`track_daily_streams`, its monthly partitions,
`track_daily_stream_overrides`, `isrc_aliases`, and health exclusion tables have
RLS enabled and no direct `anon` access.

Ledgenta and other cross-project consumers must read only the column-limited
`*_public` views, for example `track_daily_streams_effective_public`,
`tracks_public`, `playlist_memberships_public`, `playlists_public`,
`playlist_daily_stats_public`, `playlists_with_latest_stats_public`, and
`collector_daily_agg_public`. Keep those views read-only (`SELECT` only) unless a
new integration contract explicitly requires more.

### Environment variables (web app)

Defined in `web/env.example`:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-only)
- `SPOTIFY_CLIENT_ID` (server-only)
- `SPOTIFY_CLIENT_SECRET` (server-only)
- `REVALIDATE_SECRET` (server-only; used by revalidation endpoints if/when enabled)
- `CRON_SECRET` (server-only; Vercel Cron sends this as Bearer token for `/api/cron/ensure-partitions`)
- `OPENAI_API_KEY` (optional, server-only; enables SAI embeddings + chat)
- `OPENAI_EMBED_MODEL` (optional; default `text-embedding-3-small`)
- `OPENAI_CHAT_MODEL` (optional; default `gpt-4o-mini`)
- `SAI_EMBED_DIMS` (optional; default `1536`)
- `SAI_ADMIN_TOKEN` (optional, server-only; secures admin-only SAI endpoints like reindex/diagnostics; send as header `x-sai-admin-token`)
- `SB_HEALTH_DEBUG_TOKEN` (optional, server-only; with `debug=1` on `/api/health-summary`, send as header `x-sb-health-debug-token`)

### Environment variables (ingestion)

Used by `scripts/ingest_exports_to_supabase.py`:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- Optional:
  - `SUPABASE_STORAGE_BUCKET` (defaults to `spotibase-exports`)
  - `SUPABASE_STORAGE_PREFIX` (defaults to `exports`)

---

## Data model (Supabase/Postgres): the important parts

> This is intentionally “conceptual” and focused on how the app uses the data. Check Supabase schema for exact columns.

### Tables you should know

- `tracks`
  - One row per ISRC (primary track identity)
  - Spotify enrichment fields live here (artist ids/names, album image, track id)
- `track_daily_streams`
  - One row per (run_date, isrc) with a **cumulative snapshot**
  - Daily deltas are derived by differences across days
- `playlists`
  - One row per `playlist_key` (display name, types, optional Spotify playlist data, optional `collector`)
- `playlist_memberships`
  - Time-travel membership (`valid_from`, `valid_to`)
- `playlist_daily_stats`
  - One row per (run_date, playlist_key) containing precomputed totals/daily deltas
- `ingestion_runs`, `raw_exports`, `ingestion_warnings`
  - Operational metadata and diagnostics
- `health_warning_exclusions`
  - Suppresses intentional “non-catalog tracks” warnings (global or per-playlist)
- `health_unplayable_track_exclusions`
  - Exclusions for unplayable/taken-down tracks in health checks
- `spotify_artist_images`
  - Cache table for artist images (reduces Spotify API calls)
- `user_settings`
  - Per-user preferences (payout rate, currency, chart options, SAI toggle, home filters)
- `track_daily_stream_overrides`
  - Manual corrections to stream snapshots (with audit notes); consumed via effective views
- `collector_monthly_actual_revenue`
  - Monthly “actual revenue” overlays entered in the Collectors page
- `track_daily_streams_effective` (view)
  - Resolves `track_daily_streams` + manual overrides into a single effective snapshot
- `track_daily_streams_effective_public` (view)
  - Public-safe subset of the effective view (date, isrc, streams_cumulative only)

**Stream history tiers (storage).** Stream history lives in three tiers; every reader goes through the same views, so output does not depend on the tier:

| Tier | Dates | Storage |
|---|---|---|
| daily | `>= stream_history_hot_from()` (current month + 1 previous month) | partitioned `track_daily_streams` |
| compact | `stream_compact_from()` .. daily | `track_streams_monthly` (one row per ISRC per month, `bigint[]` of daily values) |
| archive | `< stream_compact_from()` | one gzip CSV per universe per month in Cloudflare R2 (`<prefix>/<own|competitor>/archive_YYYY-MM.csv.gz`), read through the Supabase Wrappers S3 foreign data wrapper |

Policy: the compact tier keeps 12 packed months (`ops.stream_archive_config.packed_months_keep`); older months become due for the archive (first month due: about Sep 2027). The monthly workflow `.github/workflows/stream_archive.yml` exports a due month, uploads it, attaches and verifies it through the FDW (counts + EXCEPT ALL both ways, streams and overrides) and then finalizes (owner-installed `ops.archive_finalize_month` removes the compact rows). Manual `workflow_dispatch` runs never email; scheduled runs email through `ops.pipeline_alerts` on failure only.

Rules that keep recent pages off R2: archived months are inheritance children of an empty parent table with a CHECK window (`ops.iso_date(d)` range), so the planner skips files outside the query's date range; app code floors "latest date" and full-history reads with `recentStreamFloor()` (`web/src/lib/streamHistoryBounds.ts`); SQL readers that used to scan all history are bounded to `stream_compact_from()`. A query that does touch archived months loads those months' whole files (no pushdown): expect a few seconds per month.

If R2 is unreachable: everything dated inside the daily and compact tiers keeps working (the archive branches are never executed); a query whose date range includes an archived month fails with a clear foreign-table error (`HV000 request failed` / `read ... failed`). Recovery: check the R2 token/bucket (`ops.stream_archive_config`, vault secrets `r2_*`), run the `Stream Archive (R2)` workflow in `selftest` mode, and see `docs/COMPACT-STREAM-STORAGE.md`.

---

## Data dictionary (fields used by the app)

<!-- tags: schema, data-dictionary, tables -->
<!-- sources: scripts/ingest_exports_to_supabase.py, web/src/app/(main-flat)/*, web/src/app/(main)/*, supabase/migrations/*.sql -->

This is a **practical schema snapshot**: it lists the fields that the current app code relies on most.
Your DB may have additional columns; those are fine.

### `tracks` (one row per ISRC)

| Field | Type (typical) | Meaning / usage |
|---|---|---|
| `isrc` | text (PK) | Track identity in StreamBase |
| `name` | text | Track title (from export / enrichment) |
| `release_date` | date/text | Release date from export when available |
| `first_seen` | date | First ingestion date this ISRC appeared |
| `last_seen` | date | Last ingestion date this ISRC appeared |
| `spotify_track_id` | text | Spotify track id (if enriched) |
| `spotify_album_image_url` | text | Album artwork URL used by UI tables |
| `spotify_lookup_misses` | integer | Consecutive Spotify ISRC search misses; resets on a match (own and competitor tracks) |
| `spotify_not_found_since` | timestamptz | Confirmed absent after two search misses; excluded from missing-enrichment Health warnings and shown as ?Not on Spotify? beside missing artwork |
| `spotify_artist_ids` | text[] | Spotify artist ids (array) |
| `spotify_artist_names` | text[] | Spotify artist names (array, aligned with ids) |

### `track_daily_streams` (one row per run date × ISRC)

| Field | Type | Meaning / usage |
|---|---|---|
| `date` | date | Run date (ingestion snapshot date) |
| `isrc` | text | Track identity |
| `streams_cumulative` | bigint/int | Cumulative streams snapshot for that run date |
| `source_run_id` | uuid/text | Links to `ingestion_runs.id` (provenance) |

### `playlists` (one row per playlist_key)

| Field | Type | Meaning / usage |
|---|---|---|
| `playlist_key` | text (PK) | Stable internal playlist identifier |
| `display_name` | text | Name shown in UI |
| `is_catalog` | boolean | Marks “catalog exports” vs operational playlists |
| `playlist_type` | text/null | Classification: Catalog, Label, Entity, Distro (used by entity/distro drift checks) |
| `entity_playlist_key` | text/null | Links a Distro playlist to its parent Entity playlist (used by `entity_distro_drift` warning) |
| `dashboard_url` | text/null | SpotOnTrack dashboard URL (pipeline config) |
| `collector` | text/null | Assigns playlist to a “collector” bucket (Collectors page) |
| `display_order` | int/null | Optional ordering in UI |
| `spotify_playlist_id` | text/null | For outbound link to Spotify |
| `spotify_playlist_image_url` | text/null | For cover image in UI |
| `spotify_last_fetched_at` | timestamptz/null | Last playlist enrichment time |

### `playlist_memberships` (time-travel membership)

| Field | Type | Meaning / usage |
|---|---|---|
| `id` | uuid/int | Internal row id |
| `playlist_key` | text | Which playlist |
| `isrc` | text | Which track |
| `valid_from` | date | First day the track is considered active in this playlist |
| `valid_to` | date/null | Last day active; null = still active |

### `playlist_daily_stats` (playlist metrics snapshot per day)

| Field | Type | Meaning / usage |
|---|---|---|
| `date` | date | Run date |
| `playlist_key` | text | Playlist |
| `track_count` | bigint/int | Number of active tracks that day |
| `total_streams_cumulative` | bigint/int | Sum of cumulative streams across tracks (catalog snapshot join) |
| `daily_streams_net` | bigint/int/null | Day-over-day delta of total streams (derived) |
| `missing_streams_track_count` | bigint/int | Tracks in playlist missing catalog snapshot that day |
| `est_revenue_total` | numeric | Estimated total revenue (derived from streams; UI rate is configurable) |
| `est_revenue_daily_net` | numeric/null | Estimated daily revenue |
| `source_run_id` | uuid/text | Link to ingestion run |

### `ingestion_runs` (one row per run date)

| Field | Type | Meaning / usage |
|---|---|---|
| `id` | uuid/text | Run id |
| `run_date` | date | Run date |
| `status` | text | `running` / `success` / `failed` |
| `started_at` | timestamptz/null | Timing |
| `finished_at` | timestamptz/null | Timing |
| `commit_sha` | text/null | Git SHA from CI (if set) |
| `logs_url` | text/null | Link to GitHub Actions run |
| `exports_prefix` | text/null | Storage prefix for exported CSVs |

### `raw_exports` (CSV metadata per run)

| Field | Type | Meaning / usage |
|---|---|---|
| `run_id` | uuid/text | Links to `ingestion_runs.id` |
| `playlist_key` | text | Which export |
| `object_key` | text | Storage path to CSV |
| `storage_bucket` | text | Storage bucket |
| `storage_prefix` | text | Storage prefix |
| `rows_count` | int | Row count in export |
| `file_sha256` | text | Hash for integrity/debugging |
| `exported_at` | timestamptz | Timestamp of export record |

### `ingestion_warnings` (diagnostics)

| Field | Type | Meaning / usage |
|---|---|---|
| `run_id` | uuid/text | Links to `ingestion_runs.id` |
| `run_date` | date | Run date |
| `playlist_key` | text/null | Playlist scope; null = global |
| `severity` | text | `critical` / `warn` / `info` |
| `code` | text | Machine-friendly identifier (see catalog below) |
| `message` | text | Human summary |
| `details_json` | jsonb | Structured payload for UI drilldowns |

### `health_warning_exclusions` (intentional suppressions)

| Field | Type | Meaning / usage |
|---|---|---|
| `id` | uuid/int | Row id |
| `code` | text | Warning code being suppressed (today: `non_catalog_tracks_present`) |
| `playlist_key` | text/null | Null = global exclusion; else per-playlist |
| `isrc` | text | Track to exclude |
| `created_at` | timestamptz | Audit |

### `spotify_artist_images` (artist image cache)

| Field | Type | Meaning / usage |
|---|---|---|
| `artist_id` | text (PK) | Spotify artist id |
| `name` | text/null | Artist name |
| `image_url` | text/null | Cached image |
| `external_url` | text/null | Spotify URL |
| `refreshed_at` | timestamptz | Cache staleness control |

---

## Warning code catalog (ingestion_warnings.code)

<!-- tags: health, warnings, ingestion -->
<!-- sources: scripts/ingest_exports_to_supabase.py, web/src/app/(main-flat)/health/page.tsx, web/src/components/health/WarningRow.tsx -->

These are the warning codes emitted by the ingestion script today:

| Code | Severity | Meaning | Where it comes from | Fix / next step |
|---|---|---|---|---|
| `missing_export` | critical | Expected CSV file is missing | ingestion script checks `exports/YYYY/MM/DD/<playlist_key>.csv` exists | Fix exporter/config; re-run export; confirm playlist_key matches |
| `zero_row_export` | critical | CSV exists but has 0 rows | ingestion script `count_csv_rows` | Investigate SpotOnTrack export page; often partial load or auth/session issues |
| `min_rows_failed` | critical | Configured minimum row threshold failed; ingestion aborted to protect integrity | ingestion script checks `Playlist.min_rows` | Fix exporter stability; only lower min_rows after confirming expected row counts |
| `track_count_swing_hard_fail` | critical | Catalog playlist changed by ≥70% vs previous day; ingestion aborted | ingestion hard safety for catalog playlists | This usually means partial export; fix exporter/run again |
| `track_count_swing` | warn/critical | Track count swing vs yesterday (warn), or catalog count dropped by > threshold (critical) | ingestion compares `playlist_daily_stats` day-over-day | Expand warning in UI to see changes; validate exports |
| `entity_distro_drift` | warn | “Entity” playlist membership doesn’t match the union of its “Distro” playlists (extra/missing tracks) | ingestion compares membership sets for `playlist_type = 'Entity'` vs all related `playlist_type = 'Distro'` playlists using `entity_playlist_key` | Fix playlist mapping or membership; use Health expansion to see extra/missing tracks |
| `distro_overlap` | warn | An ISRC appears in 2+ Distro playlists on the same day (should be exclusive) | ingestion checks overlapping membership across `playlist_type = 'Distro'` playlists | Fix distro assignment; use Health expansion / RPC to list overlapping tracks |
| `high_zero_stream_rate` | warn | Catalog export has too many rows with 0 streams | ingestion computes zero-stream ratio for catalog playlists | Investigate SpotOnTrack data freshness; ensure correct dashboard/export format |
| `catalog_streams_missing_prev_nonzero` | critical | SpotOnTrack export had missing/blank/non-numeric `spotify_streams_total` for track(s) that had non-zero cumulative streams yesterday. StreamBase records these as “missing snapshots” for today (no `track_daily_streams` row) | ingestion detects missing stream values in catalog exports and checks yesterday’s `track_daily_streams` | Treat as source instability; inspect raw CSV; decide later whether to impute/carry-forward |
| `catalog_missing_stream_snapshots` | critical | Explicit count of catalog tracks that appeared in catalog exports but did **not** get a valid `track_daily_streams` snapshot row today (missing/invalid stream totals) | ingestion compares “expected catalog ISRCs” vs today’s snapshot set | Treat as a data-quality break; inspect raw exports; consider re-ingest after fixing exporter |
| `total_streams_decreased` | critical | A playlist’s `total_streams_cumulative` decreased vs yesterday (should not happen for cumulative snapshots) | ingestion computes `playlist_daily_stats` and checks monotonicity vs previous day | Investigate catalog snapshot integrity (missing/invalid stream totals) and source exports |
| `non_catalog_tracks_present` | critical | Playlist contains tracks not present in catalog snapshot for that day | ingestion compares playlist ISRC set vs `track_daily_streams` ISRCs | If intentional: add exclusions in Settings; else fix catalog export/enrichment |
| `tracks_missing_enrichment` | info | Tracks missing Spotify enrichment (no artist ids) | ingestion checks `tracks.spotify_artist_ids IS NULL` | Run Spotify enrichment to fill metadata |
| `ingestion_exception` | critical | Script threw an exception (catch-all) | ingestion exception handler | Open run logs URL; fix root cause; rerun |

Notes:

- The Health UI also runs “drilldown” RPCs so you can expand some warnings to see impacted tracks.
- Exclusions apply primarily to `non_catalog_tracks_present`.

---

## API routes (Next.js)

- `/api/search` (**authenticated**)
  - unified search via Postgres RPC `search_all(q, max_results)`
  - hydrates artist images using DB cache `spotify_artist_images`
- `/api/search-stats` (**authenticated**)
  - hover stats using:
    - `track_daily_streams` (track)
    - `artist_total_streams_for_date` (artist)
    - `playlist_total_streams_for_date` (playlist)
- `/api/health-summary` (**authenticated session**)
  - lightweight polling payload for header banner
  - optional debug: `?debug=1` plus header `x-sb-health-debug-token` matching `SB_HEALTH_DEBUG_TOKEN` (do not pass tokens in query strings)
- `/api/breadcrumb/artist`, `/api/breadcrumb/track` (**authenticated**)
  - dynamic labels for breadcrumbs
- `/api/spotify-track` (**authenticated**)
  - best-effort Spotify lookup by ISRC (for album image)
- `/api/spotify-track-batch` (**authenticated**)
  - batch Spotify lookup by ISRC (bounded to 50 ISRCs, concurrency-limited)
- `/api/playlist-watch/*` (**authenticated**)
  - add, update, and archive watched playlists; load owner details and playlist alert rules/history
- `/api/cron/ensure-partitions`
  - ops endpoint used by Vercel Cron to keep `track_daily_streams` monthly partitions created ahead of time
  - requires `CRON_SECRET` (Authorization: Bearer)
- `/api/exports` (**JWT-validated session**)
  - redirects to a short-lived signed URL for a Storage object (`bucket` + `key` query params); requires logged-in user
- `/api/user-settings/*`
  - persisted per-user UI preferences (rate, currency display, chart zoom/start date, home filters/milestones, SAI toggle)
- `/api/collectors/comparison-drilldown`
  - paged drilldown data for Collectors comparison tables (tracks/artists/playlists)
- `/api/collectors/monthly-revenue-forecast`
  - reads/writes monthly “actual revenue” overlays when configured in DB
- `/api/admin/spotify/refresh-playlist-thumbnails`
  - admin-only maintenance endpoint for playlist thumbnail cache refresh
  - if Spotify returns no cover, the existing cached or custom thumbnail is retained
- `/api/artists/options`, `/api/playlists/options`
  - admin-only “options lists” used by config UIs (artist cache and playlist table)
- `/api/playlists/memberships`
  - admin-only membership snapshot export for one or more playlists on a date (paged internally to avoid PostgREST caps)
- `/api/reports/playlist-streams-7d`
  - admin-only XLSX report (last 7 days cumulative streams for key playlists)
- `/api/sai/*` (optional)
  - `/api/sai/chat`, `/api/sai/new`: chat endpoints
  - `/api/sai/docs/reindex`: (admin token) builds embeddings index for `/docs`
  - `/api/sai/diagnostics`: header `x-sai-admin-token` (same as `SAI_ADMIN_TOKEN`) — environment + DB capability checks

Files live under:

- `web/src/app/api/*`

---

## Postgres RPCs (Supabase): why they exist and what they do

StreamBase pushes “heavy computations” into Postgres for:

- fewer roundtrips
- correct, index-aware joins
- stable performance as tables grow
- smaller payloads to the UI

Key RPC sets:

- Search: `supabase/migrations/20260129190439_add_search_all_rpc.sql`
- Catalog artist aggregates: `supabase/migrations/20260130192235_add_catalog_artist_aggregate_rpcs.sql`
- Playlists heavy tables: `supabase/migrations/20260130200845_add_playlists_fast_tables_rpcs.sql`
- Home scatter: `home_track_scatter_points` (returns all catalog tracks + streams for a run date)
- Collectors (paged drilldowns):
  - `supabase/migrations/20260131193318_add_collector_tracks_rpc_paged.sql` (`collector_tracks_paged`)
  - `supabase/migrations/20260205185143_add_collector_artists_stats_rpc_paged.sql` (`collector_artists_stats_paged`)
  - `supabase/migrations/20260205183925_add_collector_artist_counts_rpc.sql` (`collector_artist_counts_for_date`)
- Health drilldowns:
  - `supabase/migrations/20260130200843_add_health_missing_catalog_rpcs.sql`
  - `supabase/migrations/20260130200844_add_health_track_count_swing_rpc.sql`
  - `supabase/migrations/20260130225814_add_health_missing_enrichment_tracks_rpc.sql`
  - `supabase/migrations/20260207214054_add_health_entity_distro_drift_rpc.sql` (`health_entity_distro_drift`)
  - `supabase/migrations/20260209020325_add_health_distro_overlap_rpc.sql` (`health_distro_overlap_tracks`)
  - `supabase/migrations/20260130225816_add_health_unplayable_candidates_rpc.sql` (`health_unplayable_candidates`)
- Search hover stats: `supabase/migrations/20260130200846_add_search_stats_aggregate_rpcs.sql`
- Stream override cascade: `spotibase_recompute_playlist_daily_stats_cascade`, `spotibase_remove_stream_override`; manual overrides feed `track_daily_streams_effective_public`, and `playlist_daily_stats`; the Catalog artist series is computed on demand from the effective stream value (see `supabase/migrations/20260207214055_fix_data_integrity_constraints.sql` and `supabase/migrations/20261011141439_compute_artist_series_on_demand.sql`)
- Playlists batch counts: `playlists_latest_track_counts`
- Artist collaboration graph: `supabase/migrations/20260209124432_add_artist_collaboration_graph_rpc.sql` (`artist_collaboration_graph`)
- System stats (Docs): `supabase/migrations/20260130225822_add_spotibase_system_stats_rpc.sql`

---

## Migrations checklist (what must be applied in Supabase)

<!-- tags: migrations, database, setup -->
<!-- sources: supabase/migrations/*.sql -->

If a feature is acting “weird”, the first thing to verify is whether the required SQL migrations have been applied in your Supabase project.

### Required (core)

- `supabase/migrations/20260129190439_add_search_all_rpc.sql`
  - Enables the unified search RPC (`search_all`) and trigram indexes.
  - Without it: `/api/search` will fail or return empty results.

- `supabase/migrations/20260130200846_add_search_stats_aggregate_rpcs.sql`
  - Enables hover stats RPCs for artist/playlist totals.
  - Without it: search hover numbers will be missing/incorrect.

- `supabase/migrations/20260130192235_add_catalog_artist_aggregate_rpcs.sql`
  - Enables fast artist aggregates for `/catalog`.
  - Without it: catalog will fall back to slow patterns or error when calling missing RPCs.

- `supabase/migrations/20260130200845_add_playlists_fast_tables_rpcs.sql`
  - Enables fast playlist membership tables for `/playlists`.
  - Without it: playlist drilldowns (top/added/removed) will be missing/slow.

### Health drilldowns (recommended)

- `supabase/migrations/20260130200843_add_health_missing_catalog_rpcs.sql`
- `supabase/migrations/20260130200844_add_health_track_count_swing_rpc.sql`
- `supabase/migrations/20260130225814_add_health_missing_enrichment_tracks_rpc.sql`

Without these: `/health` can still show the warning rows, but expansions/drilldowns may be missing or slow.

### Ingestion banner + health counts (recommended)

- `supabase/migrations/20260130225818_add_ingestion_read_policies.sql`

Without it (when GRANT/RLS policies are missing): the site-wide ingestion banner may show `Data ingestion status: unknown`, and warning counts/badges may be missing.

### Collectors

- `supabase/migrations/20260126181735_add_collectors_aggregate_views.sql`

Without it: `/collectors` will error when querying `collector_daily_agg` / `collector_daily_compare`.

### Optional (docs/system)

- `supabase/migrations/20260130225822_add_spotibase_system_stats_rpc.sql`
  - Enables `/docs` to display live system sizing stats (tracks/playlists/artists/etc).
  - Without it: the `/docs` stats box will show partial values.

- `supabase/migrations/20260130225821_add_spotibase_docs_inventory_rpc.sql`
  - Enables `/docs` “Inventory” box (repo migrations list + optional DB inventory JSON).
  - Without it: the DB inventory section shows “—”.

- `supabase/migrations/20260130225820_add_sai_docs_embeddings.sql` (optional, SAI)
  - Enables docs embeddings storage (`sai_doc_chunks`) + the `sai_docs_search` RPC.
  - Without it: SAI falls back to lexical docs search (or has no vector retrieval if enabled in code).

### Optional (partitioning automation)

- `supabase/migrations/20260207192115_add_ensure_track_daily_streams_partitions.sql`
  - Adds `ensure_track_daily_streams_partitions(months_ahead)` which is used by `/api/cron/ensure-partitions`.
  - If you have partitioned `track_daily_streams`, you should run this monthly (Vercel Cron recommended; set `CRON_SECRET` in `web/env.example`).

---

## Performance, scale, and “how much can it handle?”

This section is intentionally **honest**: it describes what the current design *should* handle reliably, and what will become the bottleneck first.

### What grows the fastest

- `track_daily_streams` grows as:
  - \( \text{tracks} \times \text{days} \)
  - Example: 10,000 tracks × 365 days ≈ **3.65M rows**
- `playlist_memberships` grows with playlist churn over time (adds + removals accumulate).

### Current “safe” scale (rule-of-thumb)

These are conservative, based on:

- existing index + RPC patterns in `supabase/migrations/`
- the fact that search RPC is explicitly designed for “~10k rows” scale
- deliberate UI-side limits (bounded result sizes)

- **Tracks (`tracks`)**: ~10k is “comfortably intended” today; ~50k may still work but search and joins will start to need more indexing/materialization.
- **Daily snapshots (`track_daily_streams`)**: a few million rows should be workable on a typical Supabase Postgres instance *if indexes exist*; tens of millions is where you’ll want stronger DB sizing and/or partitioning/materialized aggregates.
- **Playlists (`playlists`)**: hundreds is fine; thousands is still reasonable but you’ll want to watch the “top playlists” and membership computations.
- **Artists (derived)**: roughly proportional to tracks; the costly part is not counting artists but joining to snapshots.

### Built-in “limits” in the current code (important for reliability)

- Catalog:
  - Recent tracks used to derive artist dropdown: ~2000 rows (`catalog/page.tsx`)
  - Track list per artist: capped at 800 rows
  - Track series fetch: capped (`maxRows`) when pulling per-track time series
- Search:
  - Returns up to ~40 results per query
  - Artist image hydration only for top ~20 artists per query

These are intentional guardrails to prevent the UI from trying to load “the entire database” at once.

### Partitioning (already implemented)

`track_daily_streams` is now **partitioned by month**. This means:

- Queries that filter by date only touch the relevant monthly partition (partition pruning).
- New partitions must exist before inserting data for a new month.
- The helper `ensure_track_daily_streams_partitions(months_ahead)` creates missing partitions and is automated via `/api/cron/ensure-partitions` (Vercel Cron, 1st of every month). Set `CRON_SECRET` in your env.
- See `docs/PARTITIONING-TRACK-DAILY-STREAMS.md` for the full details.

### If you outgrow the current scale, the next upgrades are

- Add/verify indexes in migrations (especially GIN/trgm and snapshot date/isrc composite indexes).
- Push more work into Postgres (RPCs/materialized views) so the app never scans large tables.
- Add materialized aggregates (artist/playlist rollups per day) if snapshot joins get slow.
- Cache “hot paths” with run-date keyed cache keys (already used in search).

---

## Debugging (practical playbook)

### “Why is the date off by 2 days?”

- You’re looking at **data date**, but the DB stores **run date**.
- SpotOnTrack lag is defined in `web/src/lib/sotDates.ts`.

### “Why does Health show non-catalog tracks?”

- The playlist membership contains ISRCs that do **not** exist in `track_daily_streams` for that run date.
- If intentional, add exclusions in `health_warning_exclusions` with code `non_catalog_tracks_present`.

### “Why is search missing images?”

- Artist images are hydrated through the DB cache table `spotify_artist_images`.
- If missing/stale, they refresh on-demand (best-effort) or via the refresh script.

---

## Operations runbook (copy/paste friendly)

<!-- tags: ops, runbook, troubleshooting -->

### “I want to confirm today’s ingestion succeeded”

- Go to `/health`
- Look at the latest run in “Ingestion Runs”
- If `status != success`, open the `logs_url` for the failing run

### “I want the raw CSV that was ingested”

- Go to `/health`
- In “Raw Exports”, click the `csv` link for the playlist key you want
- If the link is missing, confirm `raw_exports` rows exist for that `run_id`

### “Health shows non-catalog tracks; I know they’re intentional”

- Go to `/settings`
- Add exclusions for the ISRC(s) under the `non_catalog_tracks_present` code
- Re-check `/health` (the UI also hides warnings that are fully excluded)

### “Search feels slow or incomplete”

Checklist:

- Confirm search migration exists/applied:
  - `supabase/migrations/20260129190439_add_search_all_rpc.sql` (trigram + `search_all`)
- Confirm stats migration exists/applied:
  - `supabase/migrations/20260130200846_add_search_stats_aggregate_rpcs.sql`
- Confirm artist cache table exists:
  - `supabase/migrations/20260130225823_add_spotify_artist_image_cache.sql`
- If images are missing:
  - run `web/scripts/refresh_spotify_artist_images.mjs` (or let on-demand refresh fill hot entries)

### “Numbers don’t match Spotify”

- Remember:
  - StreamBase uses SpotOnTrack exports (lagged)
  - UI shows **data date** (run date minus 2 days)
  - Tables store cumulative snapshots; daily is derived by difference

---

## Collectors admin guide (how to maintain collectors)

<!-- tags: collectors, admin, playlists -->
<!-- sources: web/src/app/(main-flat)/collectors/page.tsx, supabase/migrations/20260126181735_add_collectors_aggregate_views.sql -->

### What a collector is (in this codebase)

- A “collector” is a **label on playlists** (`playlists.collector`)
- The Collectors page aggregates playlist metrics by that label

### How collector metrics are computed

- Views are created in `supabase/migrations/20260126181735_add_collectors_aggregate_views.sql`:
  - `collector_daily_agg`: sums `playlist_daily_stats` across all playlists assigned to a collector, per day
  - `collector_daily_compare`: adds window comparisons (yesterday delta, delta vs previous 7-day average)
- `supabase/migrations/20260521004156_add_collector_entity_playlist_stats_setting.sql` adds an opt-in alternate scope where TG uses `tg_total` and PL uses `p_total`; other collectors remain assigned-playlist based.

### How to add/remove playlists from a collector

- Update the playlist row in `playlists`:
  - set `collector` to one of the supported codes (today: `A`, `K`, `N`, `PL`, `TG`, `NL`)
  - set it to null to exclude it from collectors

### What happens if a playlist has no collector?

- It will still appear on `/playlists`
- It will **not** be included in collector aggregates (views filter `collector IS NOT NULL`)

---

## Extending the system safely (how to add features without slowing it down)

- Prefer adding Postgres RPCs (with indexes) over client-side scanning.
- Keep ingestion idempotent per run date.
- Emit structured warning details (`details_json`) when you add new warning types.
- Update this doc in 3 places:
  - “What each page does”
  - “Data model”
  - “Debugging” + “Performance/scale”

---

## KPI & metric definitions (exact meaning of numbers you see)

<!-- tags: kpis, metrics, semantics -->
<!-- sources: scripts/ingest_exports_to_supabase.py, web/src/app/(main-flat)/page.tsx, web/src/app/(main-flat)/playlists/page.tsx, web/src/app/(main-flat)/catalog/page.tsx, web/src/app/(main-flat)/collectors/page.tsx -->

This section defines the “official meaning” of the most important metrics shown in the UI.

### Track-level

| KPI/Label | Definition | Source |
|---|---|---|
| Track total streams | `track_daily_streams.streams_cumulative` for the selected run date | `track_daily_streams` |
| Track daily streams | `today(streams_cumulative) - yesterday(streams_cumulative)` (when both exist); some views clamp at 0 | derived |
| Track revenue (est.) | `streams * (rate_per_1k / 1000)` | UI uses the configured “Rate” setting (default 2.00 per 1,000) |

### Playlist-level (`playlist_daily_stats`)

| KPI/Label | Definition | Notes |
|---|---|---|
| Tracks | `track_count` | active membership size on that day |
| Total streams | `total_streams_cumulative` | sum of cumulative streams across tracks (using catalog snapshot) |
| Daily streams (net) | `daily_streams_net` | day-over-day delta of `total_streams_cumulative` |
| Missing streams tracks | `missing_streams_track_count` | membership tracks missing from catalog snapshot that day (after exclusions) |
| Revenue (daily/total) | derived from `daily_streams_net` / `total_streams_cumulative` | UI uses the configured “Rate” setting (default 2.00 per 1,000) |

### Catalog (artist aggregates)

| KPI/Label | Definition | Source |
|---|---|---|
| Artist total streams (series) | sum of `track_daily_streams.streams_cumulative` across tracks where `spotify_artist_ids` contains the artist id | `catalog_artist_series` RPC |
| Top tracks (daily) | ranked by per-day delta (run date vs run date-1) | `catalog_artist_top_tracks_daily` RPC |
| Top tracks (total) | ranked by cumulative streams on run date | `catalog_artist_top_tracks_total` RPC |

### Collectors

| KPI/Label | Definition | Source |
|---|---|---|
| Collector aggregates | sums across all playlists assigned to a collector per day | `collector_daily_agg` view |
| Collector compare deltas | yesterday delta and vs previous 7-day average | `collector_daily_compare` view |
| TG/PL entity collector aggregates | when enabled in Settings, TG/PL use `TG Total` / `P Total` entity playlists | `collector_daily_agg_entity_playlists`, scoped collector RPCs |

---

## UI label → KPI dictionary (exact on-screen text mapping)

<!-- tags: kpis, ui, reference -->
<!-- sources: web/src/app/(main-flat)/page.tsx, web/src/app/(main-flat)/playlists/PlaylistMetricsClient.tsx, web/src/app/(main-flat)/collectors/CollectorsClient.tsx, web/src/app/(main-flat)/health/page.tsx -->

Use this when you (or SAI) want to map what you see on screen to the canonical definition.

### Home (`/`)

| UI label | Meaning |
|---|---|
| `Revenue (Daily)` | derived from `daily_streams_net × (rate_per_1k / 1000)` (Rate is configurable in Settings) |
| `Streams (7d)` | sum of last 7 days of `daily_streams_net` (requires ≥2 valid daily points to display) |
| `Streams (30d)` | sum of last 30 days of `daily_streams_net` (requires ≥2 valid daily points) |
| Recent History: `Tracks` | `track_count` |
| Recent History: `Total Streams` | `total_streams_cumulative` |
| Recent History: `Daily` | `daily_streams_net` |

### Playlists (`/playlists`)

| UI label | Meaning |
|---|---|
| `Total streams` | `playlist_daily_stats.total_streams_cumulative` |
| `Daily streams` | `playlist_daily_stats.daily_streams_net` |
| `Est. revenue (cumulative)` | derived from `playlist_daily_stats.total_streams_cumulative × (rate_per_1k / 1000)` |
| `Est. revenue (daily)` | derived from `playlist_daily_stats.daily_streams_net × (rate_per_1k / 1000)` |
| `Track count` | `playlist_daily_stats.track_count` |
| `Track change (daily)` | `today(track_count) - yesterday(track_count)` (can be negative) |
| `Track count over time` | chart of `track_count` snapshots over the chosen range |

### Collectors (`/collectors`)

| UI label | Meaning |
|---|---|
| `Est. revenue (daily)` | derived from `collector_daily_agg.daily_streams_net × (rate_per_1k / 1000)` |
| `Est. revenue (total)` | derived from `collector_daily_agg.total_streams_cumulative × (rate_per_1k / 1000)` |
| `Daily streams` | `collector_daily_agg.daily_streams_net` |
| `Total streams` | `collector_daily_agg.total_streams_cumulative` |
| Compare table: `Yesterday` | value minus `*_delta_yday` (yesterday reconstructed) |
| Compare table: `7d avg` | value minus `*_delta_ma7` (previous 7-day avg reconstructed) |

### Health (`/health`)

| UI label | Meaning |
|---|---|
| `Warnings` | rows from `ingestion_warnings` filtered by date/severity/playlist |
| Table: `Severity` | `ingestion_warnings.severity` |
| Table: `Code` | `ingestion_warnings.code` |
| Table: `Playlist` | `ingestion_warnings.playlist_key` (nullable) |
| Table: `Message` | `ingestion_warnings.message` |
| `All Missing Catalog Tracks` | output of `health_missing_catalog_tracks(run_date)` |
| `Ingestion Runs (30d)` | last 30 rows from `ingestion_runs` |
| `Raw Exports` | rows from `raw_exports` for the selected run |

---

## Data contracts / invariants (things that should always be true)

<!-- tags: contracts, invariants, correctness -->
<!-- sources: scripts/ingest_exports_to_supabase.py, supabase/migrations/*.sql -->

These are “system rules” that future changes should preserve unless you intentionally redesign.

### Identity & joins

- `tracks.isrc` is the primary track identity (unique key).
- `track_daily_streams.isrc` joins to `tracks.isrc`.
- `playlist_memberships` references tracks by ISRC (not Spotify track id).

### Snapshot semantics

- `track_daily_streams.streams_cumulative` is a **cumulative snapshot**, not a delta.
- “Daily streams” are derived by difference of cumulative snapshots between adjacent days.
- Cumulative snapshots should be **monotonic non-decreasing** per ISRC and (by summation) per playlist total. If totals decrease, StreamBase emits critical health warnings (see `total_streams_decreased`).
- If SpotOnTrack exports contain missing/invalid `spotify_streams_total` values:
  - StreamBase may record that day as a **missing snapshot** for affected ISRCs (no row in `track_daily_streams` for that date), because `streams_cumulative` is non-nullable in the current schema.
  - The Health page surfaces this via `catalog_streams_missing_prev_nonzero` and `catalog_missing_stream_snapshots`.

### Membership semantics

- `playlist_memberships.valid_to IS NULL` means the track is currently active in that playlist.
- A membership is active on date D if:
  - `valid_from <= D` and (`valid_to IS NULL` or `valid_to >= D`)

### all_catalog semantics

- `all_catalog` is virtual and derived as `releases ∪ ext` (unless explicitly changed).
- If you change the definition, update:
  - ingestion derivation
  - any RPCs that special-case `all_catalog`
  - the docs + KPI semantics

### Health exclusion semantics

- `health_warning_exclusions` only suppresses the warning code it’s associated with.
- Today it primarily affects `non_catalog_tracks_present` and “missing catalog tracks” lists.

---

## Data freshness & “what is the latest day?”

<!-- tags: freshness, dates, lag -->
<!-- sources: web/src/lib/sotDates.ts, web/src/app/(main-flat)/health/page.tsx, web/src/app/(main-flat)/page.tsx, web/src/app/api/search-stats/route.ts -->

### SpotOnTrack lag (run date vs data date)

- DB columns use **run dates** (ingestion snapshot dates).
- UI frequently shows **data dates** by shifting `SOT_DATA_LAG_DAYS` (currently 2 days).

### “Latest day” used in different places

- Home: newest `playlist_daily_stats.date` for the selected playlist_key
- Catalog: often treats newest `playlist_daily_stats.date` for `all_catalog` as canonical
- Search stats: uses newest `playlist_daily_stats.date` for `all_catalog` as `latestRunDate`
- Health: newest `ingestion_runs.run_date`

If these disagree, likely causes:

- ingestion succeeded but stats didn’t populate (or vice versa)
- partial ingestion for a date
- multiple pipelines writing different subsets

---

## Index & performance checklist (what to verify when scaling)

<!-- tags: performance, indexes, database -->
<!-- sources: supabase/migrations/20260129190439_add_search_all_rpc.sql, supabase/migrations/20260130200846_add_search_stats_aggregate_rpcs.sql, supabase/migrations/20260130192235_add_catalog_artist_aggregate_rpcs.sql, supabase/migrations/20260130200845_add_playlists_fast_tables_rpcs.sql -->

When performance regresses, it’s usually one of:

- missing index
- an unbounded query (no limit/range/date filters)
- doing aggregation in JS instead of Postgres

### Must-have indexes (current migrations)

- Search: trigram GIN indexes on names (`supabase/migrations/20260129190439_add_search_all_rpc.sql`)
- Artist contains filter: GIN on `tracks.spotify_artist_ids`
- Snapshot lookups: composite indexes on `track_daily_streams`
- Membership: partial indexes for current/removed memberships

### First table to outgrow

`track_daily_streams` dominates growth. **Partitioning by month is already in place** (see the [Partitioning (already implemented)](#partitioning-already-implemented) section above).

If performance still regresses at scale, next steps would be:

- ensure all heavy queries are date-bounded
- add materialized aggregates (artist/playlist rollups per day)

---

## Backup / recovery & “bad data” playbook

<!-- tags: recovery, ops, ingestion -->
<!-- sources: scripts/ingest_exports_to_supabase.py, web/src/app/(main-flat)/health/page.tsx -->

### If ingestion wrote bad data for a day

Recommended approach:

1) Identify the run date (`/health` → ingestion runs).
2) Inspect raw exports for that run date (download CSVs).
3) Fix exporter/config.
4) Re-run ingestion idempotently for the same run date.

Notes:

- Ingestion is designed to be re-runnable for a run date:
  - it upserts config + stats
  - it clears stale warnings for an existing run id
- When SpotOnTrack is unstable, you may see critical warnings like:
  - `catalog_streams_missing_prev_nonzero`
  - `catalog_missing_stream_snapshots`
  - `total_streams_decreased`
  These indicate “source data quality break”, not necessarily a bug in StreamBase.

### If you need rollback

Only do this with a deliberate plan:

- delete rows for the target `run_date` in affected tables (`track_daily_streams`, `playlist_daily_stats`, and any run-scoped tables)
- re-run ingestion

---

## Schema change protocol (for future you + AI agents)

<!-- tags: protocol, migrations, maintainability -->

When adding a feature that touches data:

- **Database**
  - add a migration (`supabase/migrations/*.sql`)
  - add indexes before heavy RPC logic
- **Web**
  - prefer RPCs for heavy queries
  - keep reads bounded (limit/range/date filters)
- **Docs**
  - update:
    - Data dictionary rows
    - KPI definitions
    - Migrations checklist
    - Debugging/runbooks
  - add `<!-- tags: ... -->` and `<!-- sources: ... -->` where appropriate

---

## Adding a new playlist/dashboard (playlist_key playbook)

<!-- tags: playlists, pipeline, ops -->
<!-- sources: scripts/ingest_exports_to_supabase.py, config/playlists.csv -->

### Steps

1) Add row to `config/playlists.csv`:
   - `playlist_key` (stable)
   - `display_name`
   - `is_catalog`
   - `playlist_type`
   - `dashboard_url`
   - `sot_playlist_id` and `sot_dashboard_name`
   - optional `min_rows` (recommended)
2) Add or update the `public.playlists` metadata when the playlist needs a Spotify ID,
   custom thumbnail, display order, collector, or Entity mapping. Store project-owned
   thumbnails under `web/public/playlist-logos/` and use an absolute web path such as
   `/playlist-logos/example.png`.
3) Export and confirm CSV exists:
   - `exports/YYYY/MM/DD/<playlist_key>.csv`
4) Run ingestion for that day.
5) Verify:
   - `/health` shows the raw export row
   - `/playlists` includes the playlist
   - `playlist_daily_stats` has rows for it

### Interaction with `all_catalog`

`all_catalog` is derived as `releases ∪ ext` today.

Adding a new playlist_key does not automatically affect `all_catalog`.
Changing what “whole catalog” means requires updating ingestion logic + any RPCs that treat `all_catalog` specially.

---

## Query param & URL reference (quick lookup)

<!-- tags: urls, reference -->
<!-- sources: web/src/app/(main-flat)/catalog/page.tsx, web/src/app/(main-flat)/playlists/page.tsx, web/src/app/(main-flat)/collectors/page.tsx, web/src/components/shell/SearchBar.tsx, web/src/app/(main-flat)/health/page.tsx -->

| Page | Key params | Meaning |
|---|---|---|
| `/catalog` | `artist_id`, `isrc`, `range` | choose artist/track and range window |
| `/playlists` | `playlist_key`, `range` | choose playlist and range window |
| `/collectors` | `collector`, `range`, `start`, `end` | choose collector and time window (custom date range supported) |
| `/health` | `severity`, `playlist`, `date` | filter warnings and select data date |
| `/library` | `id`, `q`, `entity`, `year`, `distro`, `genre`, `sort`, … | open a release; search, filter and sort the list (admin only) |
| `/login` | `next` | redirect destination after login |

---

## Observability & monitoring (recommended)

<!-- tags: monitoring, performance -->

As the dataset grows, you’ll want to be able to answer:

- Which pages/queries got slow?
- Did ingestion finish on time?
- Did we miss exports today?

Suggested lightweight additions:

- Enable timing logs for cached queries when debugging:
  - `SB_TIMING=true` and optionally `SB_TIMING_SLOW_MS=250`
- Add a daily “ingestion SLA” check:
  - expected latest run date vs actual latest run date
  - alert when stale beyond lag tolerance

## AI assistant (SAI)

<!-- tags: sai, chatbot -->

This section is only relevant if you enable the SAI chat button in `/settings`.

### Can SAI (StreamBase AI) read these docs later?

Yes — recommended approach is **RAG (retrieval augmented generation)**:

- Treat `docs.md` as a source-of-truth corpus
- Chunk by `##` sections (this page already follows that structure)
- Index chunks (embeddings + metadata: tags/sources)
- Retrieve relevant chunks at question time

This keeps SAI grounded in the actual system behavior and avoids hallucinating.

### Canonical facts SAI should learn

- Track identity is ISRC.
- Artist identity is Spotify artist id; artists are derived from track arrays (no artists table).
- Snapshot tables store cumulative values; daily deltas are derived.
- `all_catalog` is a union/virtual playlist used as the canonical “whole catalog” lens.
- SpotOnTrack lag: `SOT_DATA_LAG_DAYS = 2` (UI shifts dates).

### Question → where the answer lives

- “How do I find a track?” → Search bar → `/api/search` → `search_all`
- “Artist total streams today?” → `/api/search-stats` → `artist_total_streams_for_date`
- “Top tracks for artist X?” → Catalog RPCs (`catalog_artist_top_tracks_daily/total`)
- “Why is health warning present?” → `ingestion_warnings` + relevant health RPC for drilldown
- “What changed in playlist Y?” → playlist/health membership RPCs (`playlist_added_tracks`, `playlist_removed_tracks`, `health_track_count_swing_tracks`)

### SAI ingestion spec (recommended format for RAG)

#### Recommended ingestion source(s)

- Primary: `web/src/app/(main-flat)/docs/docs.md`
- Secondary:
  - `scripts/ingest_exports_to_supabase.py` (warning meanings + ingestion logic)
  - `supabase/migrations/*.sql` (RPC definitions + performance indexes)

#### Chunking rules

- Chunk by `##` section boundaries.
- Keep each chunk:
  - title
  - body markdown
  - tags (from `<!-- tags: ... -->`)
  - sources (from `<!-- sources: ... -->`)

#### Retrieval rules (practical)

- Always retrieve:
  - at least 1 “page behavior” chunk (how to do X)
  - at least 1 “data model/RPC” chunk (where the numbers come from)
  - at least 1 “debugging/runbook” chunk when the user asks “why” or “error”

#### Answer policy

- If a question is about numbers, SAI should:
  - state which table/RPC defines the number
  - state run date vs data date assumptions
  - warn when the answer is an estimate (e.g. track_daily_streams reltuples estimate)

### SAI answer templates (for consistent chatbot responses)

If you want SAI to be reliable, enforce answer structure.

#### Template: “What does metric X mean?”

- **Definition** (1 sentence)
- **Where it comes from** (table/RPC/column)
- **Date semantics** (run date vs data date)
- **Edge cases** (day 1, missing yesterday, missing snapshot, exclusions)
- **How to verify in UI** (page + click path)

#### Template: “Why is number X wrong?”

- **Most likely causes** (ordered)
- **How to confirm** (tables/pages to check)
- **Fix** (what to run/change)
- **Prevent recurrence** (min_rows, indexes, guardrails)

#### Template: “How do I do X in the app?”

- **Path** (URL / nav path)
- **Steps** (3–6 bullets)
- **Data impact** (tables/RPCs touched/read)

### SAI security constraints (non-negotiable)

- Never expose secrets (`SUPABASE_SERVICE_ROLE_KEY`, Spotify secrets, cookies).
- Never allow writes unless explicitly authorized (avoid arbitrary SQL execution).
- Prefer “read-only + explain + point to sources”.

---

## Changelog

- 2026-10-14: Archived history now reads the in-database `legacy_catalog_daily_stats` table, and the recovered 2023-2025 per-track history is loaded into the stream tiers (compact, then R2). Health/Home event lists ignore anything before 2026.
- 2026-08-20: Added opt-in Archived history for the ISRC-normalized 2023–2025 legacy Grafana dataset. Legacy rows remain provenance-separated from live snapshots and exclude counter resets from archived daily totals.
- 2026-02-09: Major docs refresh: expanded Settings page (8 features), added config pages (`/catalog/config`, `/playlists/config`, `/playlists/config/settings`), updated performance section (partitioning is now implemented), added SAI/CRON env vars, expanded data dictionary (6 new tables/views), added 10+ missing RPCs, updated `playlists` table fields (`entity_playlist_key`, `playlist_type` semantics), route layout (`(main-flat)` primary), expanded API routes list, new health warning codes (`entity_distro_drift`, `distro_overlap`), GitHub Actions schedule/notes, and fixed SAI docs indexing path.
- 2026-02-01: Added ingestion health warnings for missing/invalid SpotOnTrack stream totals (`catalog_streams_missing_prev_nonzero`, `catalog_missing_stream_snapshots`) and a critical check for day-over-day decreases in playlist total streams (`total_streams_decreased`).
- 2026-01-31: Added migrations checklist, SAI ingestion spec, optional system stats RPC, and per-section tags/sources UI.
- 2026-01-31: Added security/access model, data dictionary, warning catalog, ops runbook, collectors admin guide, API batch lookup docs, and FAQ.
- 2026-01-31: Added cookbook, per-page actions, collectors definition, scale guidance, and docs search/collapse UI.
- 2026-01-31: Added `/docs` page + initial architecture docs.


## Home diagnostics performance

After each successful ingestion, StreamBase refreshes Home diagnostic snapshots for negative daily stream corrections, artist and track weekend dips, and artificial spikes. Own-catalog and competitor snapshots are kept separately; competitor label scatter is also precomputed. Home uses these snapshots when they match the selected date, scope, and settings, and falls back to live calculations when a snapshot does not apply or is unavailable.
The displayed calculations stay the same. Default spike settings are ratio
1.25, baseline 50, grace 14 days, crossing cap 1500, weekends excluded and a
30-day inclusive window ending on the selected latest run date. Changed
settings or windows use the existing live calculations. Missing snapshots,
new stream overrides or a newer successful ingestion also use live results.
Own-catalog stale-track repair jobs refresh diagnostics after writing stream
overrides. Successful refreshes retain snapshots from the run date back through
30 days earlier; older selections continue to use live calculations.
See `docs/COMPETITOR-MODE-OPERATIONS.md` for migration and refresh details.

## Daily territory availability

The `spotify_market_availability_daily.yml` workflow runs **daily at 21:00 UTC / 01:00 Dubai**, started by the database scheduler (job `streambase-market-availability`). It is own-catalog only. **Apply `supabase/migrations/20261106233500_add_spotify_market_availability.sql`, then `20261107090000_reschedule_market_availability_daily.sql`, then `20261108100000_rename_market_availability_workflow_daily.sql` (re-points the scheduler at the renamed file) and `20261108110000_add_territory_scan_coverage.sql` (Health coverage).**

For every own-catalog track with a Spotify id it records the territories (Spotify "markets", i.e. countries) where the track is **not** playable. Results appear in three places:

- **Health → Territories**: restricted tracks, biggest first, with the distributor, latest daily streams, missing territories, a coverage bar and any unusual restriction reason. Click territory chips to filter, pick a distributor, search artist, title or ISRC, switch to **By distributor**, and download the filtered rows as CSV. A Recent changes list sits below. Hidden until the first scan.
- **Home → Territories** (own-catalog mode, admin): a collapsed list, with tracks unavailable everywhere first, a By track / By distributor switch and Recent changes.
- **Catalog**: a badge under the selected track, such as "Live in all 183 territories" or "Not on Spotify in Brazil, India, Mexico, Pakistan 179/183". Click it for a world map (missing territories red, the rest green; hover for the country), the full territory list and that track's change history.

A track newly lost in a market is emailed; regained markets are only recorded. The first scan seeds the table silently. Safety valves stop a run without writing if more than 20% of checks come back missing, or more than 10% of tracks lose 10 or more markets at once. Run **Actions → Spotify Territory Availability (daily) → Run workflow** with `dry_run=true` (optionally an `artist`) to check without writing; a CSV report is attached to the run.

### Which API, and what it costs

It uses the **official Spotify Web API** with StreamBase's existing Spotify app credentials (`SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`, client-credentials token), the same app the takedown watch and enrichment use. The API is **free**; the only limit is Spotify's **per-app request quota**, which Spotify does not publish. GitHub Actions minutes for the run are free on the current setup. No RapidAPI or other paid service is involved.

**Why not a RapidAPI Spotify wrapper?** Free tiers are typically a few hundred requests a month (not enough for one catalog scan a day), they are unofficial proxies running on someone else's credentials, and their data comes from Spotify anyway. The official API gives the same answer for free.

### The market universe

The list of markets is taken each run from the `available_markets` of a globally released major-label reference track (184 markets), **minus Kosovo (`XK`)**: Spotify rejects `market=XK` with HTTP 400 for every track, so it cannot be checked. That leaves **183 checkable markets**.

### How a scan works (and why it only needs a few hundred requests)

Spotify's `GET /v1/tracks?ids=…` accepts up to **50 track ids per request**. Called *without* a market, each returned track includes its full `available_markets` list, so one request answers "where is this available?" for 50 tracks at once.

| Pass | What it does | Requests for ~3,200 tracks |
|---|---|---|
| A. List | `available_markets` for every stored Spotify id, 50 per request | ~64 |
| B. Resolve | Only ids whose list is empty (old relinked copies, see below): probe US, then GB, then DE to find the current copy, then read that copy's list | ~70–100 |
| B2. ISRC search | Only tracks still unresolved: a market-less `search?q=isrc:` and union the lists of every copy with that ISRC (capped at 150) | 0–150 |
| C. Verify | Only for markets missing from a track's list: one `?market=XX` batch per market, covering just the tracks missing it | ~20–100 |

Typical total: **~150–400 requests**, with a hard cap of **1,000** (`--max-requests`; the run aborts without writing if exceeded) and a 0.5 s gap between requests. Markets left over by the verify cap are recorded as `unverified`: they never trigger events and keep their previous state (on a track's first scan they make no claim at all, so no false gaps are seeded).

**Why not just ask market by market?** That is 64 batches × 183 markets ≈ **11,700 requests**. The first full run (7 Nov 2026) did exactly that and Spotify answered `429 QUOTA_EXCEEDED` after ~3,200 requests in 12 minutes, blocking the whole Spotify app (takedown watch and enrichment included) for about 19.5 hours. Nothing was written. The list/resolve/verify design replaced it the same day.

### Relinking: why a stored id can show "0 markets" but still play

Spotify sometimes replaces a track with a re-delivered copy (new Spotify id, same ISRC) and silently **relinks** the old id to the new copy. The old id's own `available_markets` is then empty, even though listeners can play the track. Example: Saxena – Get You The Moon (SE6XX2310476) listed 0 markets on its stored id but plays in 179. So the scan never trusts an empty list on its own: it resolves the current copy (pass B) or searches by ISRC (pass B2) before calling anything unavailable. The `relinked` column marks tracks where this happened. Only if no copy is found anywhere is a track recorded as unavailable in every market (reason `not_found`).

### Restriction reasons

| Reason | Meaning |
|---|---|
| `market` | Spotify says the track is not licensed/released in that country. Usually a territory setting at the distributor. |
| `explicit` / `product` | Restricted by listener settings or account tier, not by the release itself. |
| `none` | Not playable there and Spotify gave no reason. |
| `not_found` | No playable copy of the recording exists on Spotify (stored id, relinked copy and ISRC search all came up empty). |
| `unverified` | Not confirmed this run (verify or search cap reached). Never alerts. |

Example from the first scan: 7 of the 45 Saxena tracks (solo covers) were blocked in Brazil, India, Mexico and Pakistan with reason `market`; Saxena – Dance Monkey (SE6QE2375858) was also blocked in Canada.

### Distributors, big tracks first, recent changes

- **Distributor** is the track's current membership of a `Distro` playlist (the same rule as the Catalog "distro" column). A territory gap is usually a distributor setting, so grouping by distributor shows which distributor to fix. Tracks with no Distro playlist are grouped last as "No distributor found".
- **Daily streams** are the latest data date minus the day before, read from the last 7 days of `track_daily_streams_effective_public` for the restricted ISRCs only (never an unbounded history read). Lists sort by daily streams, then by number of territories missing. A dash means no recent data.
- **Major markets** (US, GB, DE, BR, MX, IN, FR, CA, AU, JP, ES, IT, NL, SE, ID, PH, PL, TR) get a stronger chip and are listed first (`MAJOR_TERRITORIES` in `web/src/lib/health/spotifyMarketFormat.ts`).
- **Recent changes** come from `public.spotify_track_market_events` (last 30 days, newest 200). The Catalog modal shows the history of the selected ISRC.
- The Catalog map is drawn from `world-atlas` (110m countries) with `d3-geo`, bundled locally and loaded only when the modal opens. Very small territories the atlas leaves out (for example Singapore) are listed under the map instead.
- The list data is cached for an hour in the Territories loader (`cachedSpotifyMarketAvailability`).

### How often each track is checked

**Daily** at 21:00 UTC, one hour after the takedown watch. The few-hundred-request design fits comfortably inside the quota (the takedown watch makes ~190 requests a day). Tracks the takedown watch currently marks unavailable (`public.spotify_track_availability.status = 'unavailable'`) are **skipped**: they are unplayable everywhere, so per-territory results would be noise. A skipped track keeps its existing territory row untouched (no events, no deletes). When the takedown watch sees it back, the next scan checks it normally again.

**Release day.** When the own daily pipeline (or the Spotify enrichment run) finishes, the same workflow runs once in `--new-only` mode: it checks only catalog tracks added in the last 14 days that have no territory row yet, with a small request budget. Unlike the bulk seed, a new track missing territories at release is recorded as lost and emailed straight away. If nothing is new, it makes no Spotify calls.

### Emails

One email per run lists **Lost** and **Regained** territories per track as `Artist – Title (ISRC): lost BR, IN` and `regained CA`.

### Health and track views

- Health shows **Last successful scan** (red, with a warning at the top of Health, when it is older than 36 hours), **Checked X of Y catalog tracks**, and a collapsible list of unchecked tracks (Taken down, or Not checked yet).
- The Catalog Library has a **Territories** column (a red chip such as −4, hover for the codes) and a **Territory gaps: any / none** filter. It joins by each release's primary ISRC; releases without an ISRC, or never scanned, show nothing.
- A track's page (Catalog, own mode) has a **Territories** card: current status and a newest-first history of lost and regained territories and takedowns (up to 100 entries).

### Running it by hand

```bash
python scripts/scan_spotify_market_availability.py --artist Saxena --dry-run --report-csv out.csv
```

Flags: `--artist NAME`, `--isrc X` (repeatable), `--limit N`, `--dry-run`, `--report-csv PATH`, `--max-requests`, `--max-verify-requests`, `--max-search-requests`, `--min-interval`, `--skip-safety-valve`, `--new-only`. Needs `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`.

### Data

- `public.spotify_track_market_availability`: one row per ISRC (stored Spotify id, markets checked, available count, `unavailable_markets`, `unavailable_reasons` market → reason, `relinked`, first/last checked, when the set last changed).
- `public.spotify_track_market_events`: per-market `lost` / `gained` history with `notified_at` for the email audit.
- Both are backend-only (RLS on, service-role grants); the web app reads them with the service client after admin gating.
- Script: `scripts/scan_spotify_market_availability.py` (tests in `scripts/tests/test_scan_spotify_market_availability.py`). Web loader: `web/src/lib/health/spotifyMarketAvailability.ts`.

## Daily Spotify takedown watch

The independent `spotify_takedown_watch.yml` workflow runs daily at **20:00 UTC / 00:00 Dubai**, started by the database scheduler (`ops.dispatch_workflow`). It watches only the own catalog; competitor tables and pipelines are unaffected.

**Apply `supabase/migrations/20261010203810_add_spotify_track_availability_watch.sql` before the workflow's first run.** It creates two backend-only tables with RLS enabled and explicit service-role SELECT/INSERT/UPDATE grants, plus the service-role-only `spotify_availability_candidates()` RPC. The admin-gated own-catalog `/health` page uses the service client to read the **Spotify availability** panel. The panel hides before the migration or first successful check.

1. Candidates are ISRCs with a `track_daily_streams` snapshot in the past 30 days. The RPC includes latest cumulative streams for alert context. The shared `Postgrest.rpc_all()` helper fetches every page in stable ISRC order, advancing by the actual returned row count until an empty page, so the Data API max-rows cap cannot limit the watch to the first 1,000 tracks. Missing `tracks.spotify_track_id` values are counted and skipped; run Spotify enrichment to fill them.
2. The script obtains a client-credentials token, as existing Spotify enrichment and sync-state helpers do. It calls `GET /v1/tracks?ids=...&market=M` with up to 50 IDs, fetching market batches on demand and stopping each track at its first playable market. The default markets are US, GB, AE; override with the `SPOTIFY_AVAILABILITY_MARKETS` repository variable.
3. If Spotify denies the batch endpoint with 403/404, the run switches to `GET /v1/tracks/{id}?market=M`. A batch denial never marks tracks as removed; null batch slots are checked individually. This supports apps where the batch endpoint is unavailable under [Spotify's Development Mode changes](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide).
4. A single-track 404, an empty market list, or unplayability across the configured markets is confirmed with `GET /v1/search?q=isrc:...&type=track&market=M&limit=1` in the first market. Search is also used when the track response lacks playability fields. Playable relinked or re-delivered copies count as available. Listener restrictions (`explicit`/`product`) do not count as takedowns. Unknown restriction reasons, HTTP errors, and malformed search responses are inconclusive.
5. Definitive results update `public.spotify_track_availability`, keyed by stable `tracks.isrc`. It stores status, reason, markets checked, first/last checks, last availability, status-change time, and unavailable-since time. `public.spotify_track_availability_events` records `taken_down`/`restored` transitions with detection and notification timestamps. Unknown results leave prior state intact.
6. The workflow sends combined alerts through `.github/actions/notify-email`, then acknowledges only the successfully delivered event IDs. Unsent events remain pending for the next run. An alert JSON audit artifact is retained for seven days. Standalone CLI runs retain SMTP delivery using `NOTIFY_SMTP_PASSWORD` (and optional `TAKEDOWN_ALERT_TO`/`TAKEDOWN_ALERT_FROM` overrides).
New takedown emails are suppressed when the track was already dead in StreamBase: its effective cumulative streams were zero/null on the last catalog date or stayed flat across the last seven available catalog dates. Fewer than seven dates do not trigger the flat-stream suppression, and restorations are still emailed.

For **3,200 unique tracks**, all playable in the first market, a batch-capable app uses **64 track requests plus one token request**. If every batch needs all three markets, it uses up to **192 track requests plus up to 3,200 ISRC searches**. Single-track fallback uses **one rejected batch probe plus 3,200–9,600 track requests and up to 3,200 searches**. Null slots, retries, or token refreshes add requests. Calls are sequential with a default minimum interval of 0.5 seconds, bounded retries, and respect for `Retry-After`; a wait over 120 seconds aborts. Spotify's rate limit varies by app, so this throttle is not a quota guarantee. The workflow allows 180 minutes for fallback and backoff.

Safety valves run **before any database writes or transition emails**: at least 25 new takedowns and more than 10% of checked tracks stops the run; more than 50% inconclusive answers also stops it. The run also stops before Spotify checks, writes, or transition emails if the full fetched candidate count is less than 50% of the stored checked rows in `spotify_track_availability`, including an empty result after previous checks. This count guard applies to dry runs and compares the full candidate set before `--limit`; it cannot be bypassed by `skip_safety_valve`. Investigate pagination and the snapshot window if it trips. All guards return nonzero and trigger the workflow failure notification. Only the mass-flip guard can be bypassed with `skip_safety_valve=true`, after manually confirming the takedown. Dry runs also respect these guards and never write or email transitions.

In Actions, choose **Spotify Takedown Watch → Run workflow → dry_run=true** for a read-only catalog check. To diagnose one track without database access, set `track_id` and optional `isrc`, or run `python scripts/check_spotify_track_availability.py --track-id ID --isrc ISRC`. Full local checks support `--dry-run`, `--limit`, `--lookback-days`, and `--min-interval`.

The watch has its own concurrency group and is not chained into the daily ingestion pipeline. Successful state writes request the shared best-effort web cache refresh so the Health panel updates promptly. Its verdict covers the configured markets, not a guarantee of worldwide availability or the legal reason for removal.


### Spotify ISRC search misses

Migration `20261011161525_add_spotify_not_found_tracking.sql` adds lookup tracking to
`public.tracks` and `competitor.tracks` without changing track identity or mixing
catalogs. Apply it before deploying the updated enrichment scripts and web queries.
The migration is applied in production.

Two consecutive search misses mark a track as "Not on Spotify". Both normal and
`--only-missing` batches then defer it for 30 days; the enrichment process rechecks
these tracks monthly, and `--isrc` remains an explicit immediate retry. New tracks
are enriched immediately after ingestion by the pipeline. Manual misses leave lookup tracking unchanged; a successful
lookup clears the miss count and absence date.
Public tracks retain the first confirmation date and use `spotify_last_fetched_at`
to schedule monthly rechecks. Competitor tracks do not have that timestamp, so a
recheck miss refreshes `spotify_not_found_since` to restart the 30-day window.
Tracking writes are best-effort. Spotify API errors, malformed search responses,
and ISRCs that normalize to empty do not count as misses.
These tracks are excluded from missing-enrichment Health warnings and competitor
missing-metadata counts/lists. Other data-quality warnings still apply.
