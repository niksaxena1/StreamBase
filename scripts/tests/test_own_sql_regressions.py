"""Run the actual SQL against an isolated PostgreSQL backend without a listener."""
import os
from pathlib import Path
import re
import shutil
import subprocess

import pytest


MIGRATIONS = Path(__file__).resolve().parents[2] / "supabase/migrations"


def migration(suffix):
    return next(MIGRATIONS.glob(f"*_{suffix}.sql")).read_text(encoding="utf-8")


def function(sql, name, delimiter):
    start = re.search(rf"create (?:or replace )?function {re.escape(name)}\(", sql, re.I).start()
    end = sql.index(delimiter + ";", sql.index(delimiter, start) + len(delimiter))
    return sql[start:end + len(delimiter) + 1]


@pytest.fixture(scope="module")
def postgres(tmp_path_factory):
    bin_dir = os.environ.get("STREAMBASE_TEST_POSTGRES_BIN")
    executables = [shutil.which(str(Path(bin_dir) / name) if bin_dir else name)
                   for name in ("initdb", "postgres")]
    if not all(executables):
        pytest.skip("PostgreSQL binaries required for offline migration tests")
    initdb, backend = executables
    data = tmp_path_factory.mktemp("postgres") / "data"
    init = subprocess.run([initdb, "-D", data, "-A", "trust", "--no-locale", "-E", "UTF8", "-U", "postgres"],
                          capture_output=True, text=True, timeout=60)
    assert init.returncode == 0, init.stderr

    def execute(*sql):
        # In -j mode a blank line after a semicolon sends the complete input.
        # Wrap each test in a transaction so it can use the real object names.
        setup = """
        begin;
        create role anon;
        create role authenticated;
        create role service_role;
        create schema ops;
        create function pg_temp.check_result(ok boolean, message text) returns void
        language plpgsql as $$ begin
          if ok is not true then raise exception '%', message; end if;
        end $$;
        """
        script = re.sub(r"\n[ \t]*\n+", "\n", "\n".join([setup, *sql, "rollback;"])) + "\n\n"
        result = subprocess.run([backend, "--single", "-j", "-D", data, "postgres"], input=script.encode(),
                                capture_output=True, timeout=40)
        errors = result.stderr.decode(errors="replace")
        assert result.returncode == 0 and not re.search(r"\b(ERROR|FATAL|PANIC):", errors), errors

    return execute


def test_editing_an_override_changes_the_snapshot_revision(postgres):
    postgres("""
        create table track_daily_stream_overrides (
          id bigint primary key, date date, isrc text, streams_cumulative_override bigint
        );
    """, migration("version_own_override_edits"), """
        create temp table revisions (revision text);
        insert into revisions select public.spotibase_override_version();
        insert into track_daily_stream_overrides values (1, date '2026-12-06', 'A', 70);
        insert into revisions select public.spotibase_override_version();
        insert into track_daily_stream_overrides values (1, date '2026-12-06', 'A', 110)
        on conflict (id) do update set streams_cumulative_override = excluded.streams_cumulative_override;
        insert into revisions select public.spotibase_override_version();
        delete from track_daily_stream_overrides where id = 1;
        insert into revisions select public.spotibase_override_version();
        select pg_temp.check_result(count(distinct revision) = 4, 'each committed operation needs a revision')
        from revisions;
    """)


def test_artist_daily_rank_keeps_unknown_zero_and_negative_distinct(postgres):
    postgres("""
        create table tracks (isrc text, name text, spotify_album_image_url text, spotify_artist_ids text[]);
        create table track_daily_streams_effective_public (date date, isrc text, streams_cumulative bigint);
        insert into tracks select x, x, null, array['artist'] from unnest(array['missing','zero','negative']) x;
        insert into track_daily_streams_effective_public values
          ('2026-12-06', 'missing', 2000000), ('2026-12-06', 'zero', 0),
          ('2026-12-05', 'zero', 0), ('2026-12-06', 'negative', 10), ('2026-12-05', 'negative', 15);
    """, migration("require_adjacent_artist_track_counts"), """
        select pg_temp.check_result(array_agg(isrc) = array['zero','negative','missing'], 'unknown ranked first')
        from public.catalog_artist_top_tracks_daily('artist', '2026-12-06');
        select pg_temp.check_result(array_agg(daily) = array[null,-5,0]::bigint[], 'wrong measured deltas')
        from public.catalog_artist_top_tracks_total('artist', '2026-12-06');
    """)


def test_home_spike_rpc_includes_friday_streams_and_excludes_saturday(postgres):
    postgres("""
        create function public.stream_compact_from() returns date language sql as $$ select date '2026-01-01' $$;
        create table tracks (isrc text, name text, spotify_album_image_url text,
                             spotify_artist_ids text[], spotify_artist_names text[], first_seen date);
        create table track_daily_streams_effective_public (date date, isrc text, streams_cumulative bigint);
        insert into tracks values ('A', 'Track', null, array['artist'], array['Artist'], '2026-01-01');
        insert into track_daily_streams_effective_public
        select date '2026-11-10' + d, 'A',
          2000 + d * 100 + case when date '2026-11-10' + d = date '2026-12-06' then 200
                                when date '2026-11-10' + d >= date '2026-12-07' then 400 else 0 end
        from generate_series(0,27) d;
    """, migration("filter_own_spikes_by_stream_weekday"), """
        select pg_temp.check_result(array_agg(date) = array[date '2026-12-06'], 'weekend filter used run dates')
        from public.home_artificial_stream_spikes(p_start_date => '2026-11-10', p_end_date => '2026-12-07');
        select pg_temp.check_result(count(*) = 2, 'weekend opt-in dropped a spike')
        from public.home_artificial_stream_spikes(p_start_date => '2026-11-10', p_end_date => '2026-12-07',
                                                 p_include_weekends => true);
    """)


def test_historical_ingest_recomputes_next_existing_day_in_order(postgres):
    postgres("""
        create table playlist_daily_stats (date date);
        create temp table cascades (first_day date, last_day date);
        create function public.spotibase_recompute_playlist_daily_stats_cascade(date, date) returns void
        language sql as $$ insert into cascades values ($1, $2) $$;
        create function public.spotibase_smooth_catchups(p_end_date date, p_lookback_days integer,
          p_dry_run boolean, p_max_share numeric)
        returns table (applied boolean, first_date date) language sql as $$ select false, null::date $$;
    """, migration("smooth_own_catchups_and_recompute"), migration("recompute_next_own_snapshot_after_replay"), """
        select * from spotibase_smooth_own_catchups_and_recompute('2026-12-06', 14, false, 0.1);
        select pg_temp.check_result(count(*) = 0, 'first run created a future date') from cascades;
        insert into playlist_daily_stats values ('2026-12-07');
        select * from spotibase_smooth_own_catchups_and_recompute('2026-12-06', 14, true, 0.1);
        select pg_temp.check_result(count(*) = 0, 'dry run recomputed stats') from cascades;
        select * from spotibase_smooth_own_catchups_and_recompute('2026-12-06', 14, false, 0.1);
        select pg_temp.check_result(
          count(*) = 1 and min(first_day) = date '2026-12-06' and max(last_day) = date '2026-12-07',
          'historical replay skipped dependent next day') from cascades;
    """)


def test_collector_baselines_require_known_consecutive_calendar_days(postgres):
    postgres("""
        create table playlists (playlist_key text, collector text);
        create table playlist_daily_stats (
          playlist_key text, date date, track_count integer, total_streams_cumulative bigint,
          daily_streams_net bigint, est_revenue_total numeric, est_revenue_daily_net numeric,
          missing_streams_track_count integer, daily_streams_organic bigint, est_revenue_daily_organic numeric
        );
        insert into playlists values ('inventory', 'HX');
        insert into playlist_daily_stats
        select 'inventory', date '2026-12-01' + d, 1, 700*d,
               case when d > 0 then 700 end, d, case when d > 0 then 1 end,
               0, case when d > 0 then 0 end, case when d > 0 then 0 end
        from generate_series(0, 8) d;
    """, migration("compare_collector_calendar_days"), """
        select pg_temp.check_result(daily_streams_net is null and daily_streams_organic is null,
                                    'first observation became zero')
        from collector_daily_compare where date = '2026-12-01';
        select pg_temp.check_result(daily_streams_ma7_prev is null and daily_streams_delta_yday = 0,
                                    'unknown baseline counted as zero')
        from collector_daily_compare_entity_playlists where date = '2026-12-08';
        select pg_temp.check_result(daily_streams_ma7_prev = 700 and daily_streams_organic_ma7_prev = 0,
                                    'complete baseline or measured zero was rejected')
        from collector_daily_compare_entity_playlists where date = '2026-12-09';
        delete from playlist_daily_stats where date = '2026-12-08';
        select pg_temp.check_result(daily_streams_delta_yday is null and daily_streams_ma7_prev is null,
                                    'comparisons crossed a calendar gap')
        from collector_daily_compare where date = '2026-12-09';
    """)



def test_archived_corrections_survive_and_later_edits_invalidate_artist_cache(postgres):
    store = function(migration("add_catalog_artist_monthly_series"), "public._catalog_artist_monthly_store", "$$")
    postgres("""
        create schema stream_archive;
        create table stream_archive.own_rows (d text, isrc text, kind text, v text);
        create function ops.iso_date(text) returns date language sql immutable as $$ select $1::date $$;
        create table ops.stream_archive_months (
          universe text, month date, streams_rows bigint, overrides_rows bigint, finalized_at timestamptz
        );
        insert into ops.stream_archive_months values ('own', '2025-12-01', 2, 2, now());
        insert into stream_archive.own_rows values
          ('2025-12-20','A','s','100'), ('2025-12-21','A','s','125'),
          ('2025-12-20','A','o','120'), ('2025-12-21','B','o','55');
        create table track_streams_monthly_cold (
          isrc text, month date, vals bigint[], packed_at timestamptz default now(), primary key(isrc, month)
        );
        insert into track_streams_monthly_cold values ('A', '2025-12-01', array_fill(100::bigint, array[31]));
        create table track_daily_stream_overrides (
          id bigint, date date, isrc text, streams_cumulative_override bigint, primary key(isrc, date)
        );
        create table tracks (isrc text, spotify_artist_ids text[]);
        insert into tracks values ('A', array['artist']), ('B', array['artist']);
        create table catalog_artist_monthly (
          artist_id text, month date, vals bigint[], computed_at timestamptz, primary key(artist_id, month)
        );
        create table catalog_artist_monthly_state (
          singleton boolean primary key, compact_from date, override_version text, refreshed_at timestamptz
        );
        insert into catalog_artist_monthly_state values (true, '2026-01-01', 'old', now());
        create function public.stream_compact_from() returns date language sql stable as $$ select date '2026-01-01' $$;
        create function public.catalog_artist_monthly_refresh_hot(date, date, text[]) returns integer
        language sql as $$ select 0 $$;
        create function ops.archive_run_job(p_id bigint) returns void language plpgsql as $old$
        declare j record; v_res jsonb;
        begin
          select 'own'::text as universe, date '2025-12-01' as month into j;
              execute 'select ops.archive_finalize_month($1, $2)' into v_res using j.universe, j.month;
        end
        $old$;
    """, store, migration("version_own_override_edits"), migration("serve_archived_stream_corrections"), """
        select pg_temp.check_result(array_agg(streams_cumulative order by date,isrc) = array[120,125,55]::bigint[],
                                   'archived override or override-only point lost')
        from stream_cold_range('2025-12-01', '2025-12-31', array['A','B']);
        select refresh_catalog_artist_monthly('2026-01-04');
        select pg_temp.check_result(array_agg(streams_cumulative order by date) = array[120,180]::bigint[],
                                    'cold artist cache ignored archived corrections')
        from catalog_artist_series_precomputed('artist','2025-12-20','2025-12-21');
        insert into track_daily_stream_overrides values
          (1, '2025-12-20', 'A', 0), (2, '2025-12-20', 'B', 42);
        select pg_temp.check_result(array_agg(streams_cumulative order by isrc) = array[0,42]::bigint[],
                                    'late corrections including zero did not win')
        from stream_cold_range('2025-12-20', '2025-12-20', array['A','B']);
        select pg_temp.check_result(count(*) = 0, 'stale precomputed points returned after editing')
        from catalog_artist_series_precomputed('artist','2025-12-20','2025-12-21');
        delete from track_daily_stream_overrides;
        select pg_temp.check_result(array_agg(streams_cumulative) = array[120]::bigint[],
                                    'removing the later correction did not reveal archive')
        from stream_cold_range('2025-12-20', '2025-12-20', array['A','B']);
    """)


def test_artist_days_leave_out_tracks_that_join_or_leave_tracking(postgres):
    # Totals are the pre-existing ones: archived days carry a missing track forward for 7 days, newer days do not.
    sql = migration("artist_series_like_for_like_days")
    own = sql[:sql.index("-- Competitor totals")]
    postgres("""
        create table tracks (isrc text, spotify_artist_ids text[]);
        insert into tracks values ('A', array['artist']), ('B', array['artist']), ('C', array['artist']);
        create table points (date date, isrc text, streams_cumulative bigint);
        create table track_daily_stream_overrides_all (date date, isrc text, streams_cumulative_override bigint);
        create function public.stream_compact_from() returns date language sql stable as $$ select date '2026-01-01' $$;
        create function public.stream_cold_range(date, date, text[])
        returns table(date date, isrc text, streams_cumulative bigint) language sql stable as $$
          select p.* from public.points p where p.date between $1 and $2 and p.date < '2026-01-01' and p.isrc = any ($3) $$;
        create function public.track_daily_streams_range_isrcs(date, date, text[])
        returns table(date date, isrc text, streams_cumulative bigint) language sql stable as $$
          select p.* from public.points p where p.date between $1 and $2 and p.date >= '2026-01-01' and p.isrc = any ($3) $$;
        create function public.track_daily_streams_range(date, date)
        returns table(date date, isrc text, streams_cumulative bigint) language sql stable as $$
          select p.* from public.points p where p.date between $1 and $2 and p.date >= '2026-01-01' $$;
        insert into points select d, 'A', 1000 + 10 * (d - date '2025-12-01') from generate_series(date '2025-12-01', date '2026-01-10', interval '1 day') g(x), lateral (select x::date as d) y;
        -- B joins late with a lifetime count, misses two archived days, then one newer day.
        insert into points select d, 'B', 5000 + 10 * (d - date '2025-12-05') from generate_series(date '2025-12-05', date '2026-01-10', interval '1 day') g(x), lateral (select x::date as d) y
          where d not in ('2025-12-20', '2025-12-21', '2026-01-05');
        -- C leaves for good in the archive, and an override restores it on one newer day.
        insert into points values ('2025-12-10', 'C', 300), ('2025-12-11', 'C', 310);
        insert into track_daily_stream_overrides_all values ('2026-01-08', 'C', 400);
    """, own, """
        select refresh_track_series_breaks();
        create temp table got as select * from catalog_artist_series_breaks('artist', '2025-12-01', '2026-01-10');
        select pg_temp.check_result(
          (select jsonb_object_agg(date, delta) from got) = jsonb_build_object(
            '2025-12-01', 1000, '2025-12-05', 5000, '2025-12-10', 300, '2025-12-19', -310, '2025-12-22', 30,
            '2026-01-05', -5300, '2026-01-06', 5320, '2026-01-08', 400, '2026-01-09', -400),
          'unexpected breaks: ' || (select jsonb_object_agg(date, delta)::text from got));
        select pg_temp.check_result(count(*) = 1 and min(delta) = -400, 'the day before the range was not read')
        from catalog_artist_series_breaks('artist', '2026-01-09', '2026-01-10');
    """)


def test_empty_archive_boundary_passes_but_row_loss_fails(postgres):
    verify = function(migration("stream_archive_selftest_windows"), "ops.archive_selftest_verify", "$f$")
    # Isolate data equality from foreign scan instrumentation. Both readers use local tables.
    lo = verify.index("  -- pruning proofs")
    hi = verify.index("  return v_res", lo)
    verify = verify[:lo] + "  v_recent_scan := false; v_compact_scan := false; v_old_scan := true;\n" + verify[hi:]
    postgres("""
        create schema archive_selftest;
        create schema competitor;
        create table archive_selftest.config (universe text, test_month date);
        insert into archive_selftest.config values ('own', '2025-12-01');
        create table public.track_daily_streams_effective (date date, streams_cumulative bigint);
        create table archive_selftest.own_effective (like public.track_daily_streams_effective);
        create table public.track_daily_stream_overrides (date date);
        create function public.stream_history_hot_from() returns date language sql as $$ select date '2026-10-01' $$;
        create function ops.archive_create_foreign_tables(text,date,text,boolean) returns void language sql as $$ select $$;
        create function ops.archive_verify_month(text,date,text) returns jsonb language sql as $$ select '{"ok":true}'::jsonb $$;
        insert into public.track_daily_streams_effective values ('2025-12-22', 100), ('2026-01-24', 120);
        insert into archive_selftest.own_effective select * from public.track_daily_streams_effective;
    """, verify, migration("verify_archive_across_empty_boundary"), """
        select pg_temp.check_result((ops.archive_selftest_verify('own')->>'ok')::boolean,
                                    'matching archive gap rejected');
        delete from archive_selftest.own_effective where date = '2025-12-22';
        select pg_temp.check_result(not (ops.archive_selftest_verify('own')->>'ok')::boolean,
                                    'missing archived row was accepted');
        insert into archive_selftest.own_effective values ('2025-12-22', 100), ('2025-12-30', 150);
        select pg_temp.check_result(not (ops.archive_selftest_verify('own')->>'ok')::boolean,
                                    'extra row inside empty boundary was accepted');
    """)


def test_old_start_cannot_retry_a_recently_queued_dispatch(postgres):
    scheduler = migration("add_db_orchestrated_pipeline")
    tables = scheduler[scheduler.index("-- Per-universe schedule."):scheduler.index("-- Internal helpers")]
    tick = function(scheduler, "ops.pipeline_tick", "$$").replace("now()", "current_setting('test.clock')::timestamptz")
    postgres(tables, """
        create schema competitor;
        create schema net;
        create table public.ingestion_runs (run_date date, status text);
        create table competitor.ingestion_runs (like public.ingestion_runs);
        create table net._http_response (id bigint, status_code integer, timed_out boolean, error_msg text);
        create function ops.raise_alert(text,date,text,text,text) returns void language sql as $$ select $$;
        create function ops.flush_alerts() returns void language sql as $$ select $$;
        create function ops.dispatch_github(text,date,text) returns void language sql as $$
          insert into ops.pipeline_dispatches (universe,run_date,stage,created_at)
          values ($1,$2,$3,current_setting('test.clock')::timestamptz)
        $$;
        update ops.pipeline_config set enabled = true, max_sync_attempts = 3 where universe = 'competitor';
        insert into ops.pipeline_stage_runs (universe,run_date,stage,status,created_at)
        values ('competitor','2026-12-06','refresh','success','2026-12-06 10:00+00');
    """, tick, migration("respect_latest_pipeline_dispatch"), """
        set test.clock = '2026-12-06 12:25+00';
        select ops.pipeline_tick();
        select pg_temp.check_result(count(*) = 1, 'first attempt was not dispatched') from ops.pipeline_dispatches;
        insert into ops.pipeline_stage_runs (universe,run_date,stage,status,created_at)
        values ('competitor','2026-12-06','sync_export','started','2026-12-06 12:30+00');
        set test.clock = '2026-12-06 15:05+00';
        select ops.pipeline_tick();
        select pg_temp.check_result(count(*) = 2, 'current timed-out start was not retried') from ops.pipeline_dispatches;
        set test.clock = '2026-12-06 15:10+00';
        select ops.pipeline_tick();
        select pg_temp.check_result(count(*) = 2, 'old start spent the queued attempt') from ops.pipeline_dispatches;
        set test.clock = '2026-12-06 16:10+00';
        select ops.pipeline_tick();
        select pg_temp.check_result(count(*) = 3, 'queued attempt did not time out') from ops.pipeline_dispatches;
    """)


def test_alert_lease_prevents_duplicate_claims_and_rejects_stale_marks(postgres):
    scheduler = migration("add_db_orchestrated_pipeline")
    postgres("""
        create table ops.pipeline_alerts (id bigint, subject text, body text, sent_at timestamptz,
                                          send_attempts integer not null default 0, send_error text);
        insert into ops.pipeline_alerts (id,subject,body) values (1,'subject','body');
    """, function(scheduler, "public.pipeline_claim_alerts", "$$"),
        function(scheduler, "public.pipeline_mark_alert", "$$"),
        migration("lease_pipeline_alert_delivery"), """
        create temp table first_claim as select * from public.pipeline_claim_alerts();
        select pg_temp.check_result(count(*) = 1, 'initial claim did not return alert') from first_claim;
        select pg_temp.check_result(count(*) = 0, 'overlapping flush reclaimed active lease')
        from public.pipeline_claim_alerts();
        update ops.pipeline_alerts set claim_expires_at = now() - interval '1 second';
        create temp table second_claim as select * from public.pipeline_claim_alerts();
        select pg_temp.check_result(count(*) = 1, 'expired lease did not recover') from second_claim;
        select public.pipeline_mark_alert(id,claim_token) from first_claim;
        select pg_temp.check_result(sent_at is null and send_attempts = 2, 'expired claim marked alert')
        from ops.pipeline_alerts;
        select public.pipeline_mark_alert(id,claim_token,'SMTP rejected message') from second_claim;
        create temp table third_claim as select * from public.pipeline_claim_alerts();
        select pg_temp.check_result(count(*) = 1, 'SMTP failure did not release lease') from third_claim;
        select public.pipeline_mark_alert(id,claim_token) from third_claim;
        select pg_temp.check_result(count(*) = 0, 'sent alert was claimed again')
        from public.pipeline_claim_alerts();
    """)
