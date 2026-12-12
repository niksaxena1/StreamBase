import re
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest


MIGRATIONS = Path(__file__).resolve().parents[2] / "supabase/migrations"


def migration(name):
    return next(MIGRATIONS.glob(f"*_{name}.sql")).read_text().lower()


@pytest.mark.parametrize("kind", ["track", "artist"])
def test_weekend_dips_include_monday_and_keep_sunday_as_baseline(kind):
    sql = migration("include_monday_in_competitor_weekend_dips")
    body = sql.split(f"function competitor.home_{kind}_weekend_dips", 1)[1].split("$function$;")[0]
    lookback = int(re.search(r"using v_arr, v_sun - (\d+), v_sun", body)[1])
    counters = {0: 0, 1: 50_000, 2: 60_000, 3: 70_000, 4: 80_000, 5: 90_000, 6: 99_000, 7: 108_000}
    window = {day: total for day, total in counters.items() if day >= 7 - lookback}
    weekdays = [window[d] - window[d - 1] for d in range(1, 6) if d - 1 in window]
    assert sum(weekdays) / len(weekdays) == 18_000
    assert (window[7] - window[6]) / 18_000 - 1 == -0.5
    assert "x.date >= $2 and x.date <= $3" in body
    assert "y.date >= $2 and y.date <= $3" in body


@pytest.mark.parametrize("function", ["competitor.label_membership_churn", "public.catalog_membership_churn"])
@pytest.mark.parametrize("window", [7, 30])
def test_churn_counts_only_requested_event_dates(function, window):
    body = migration("correct_membership_churn_date_windows").split(f"function {function}")[1].split("$function$")[1]
    added = re.search(r"where (m.valid_from .+?m.valid_from <= p_as_of)", body, re.S)[1]
    removed = re.search(r"where (m.valid_to is not null.+?m.valid_to [<=>]+ p_as_of)", body, re.S)[1]
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("create table memberships (valid_from integer, valid_to integer)")
        start = 50 - window
        db.executemany("insert into memberships values (?, ?)", [
            (start, start), (start + 1, 49), (50, 50), (51, None), (start - 1, start - 1),
        ])
        result = db.execute(f"""
            select sum({added}), sum(case when {removed} then 1 else 0 end)
            from memberships m cross join (select ? as start_date, 50 as p_as_of) w
        """, (start,)).fetchone()
    assert result == (2, 2)


def test_daily_mover_ranks_keep_small_labels_and_dedupe_memberships():
    sql = migration("rank_daily_movers_per_competitor_label")
    assert "select distinct p.label_key, m.isrc" in sql
    rank = re.search(r"select movers\.\*, (.+?) as position", sql)[1]
    limit = int(re.search(r"where r\.position <= (\d+)", sql)[1])
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("create table movers (label_key text, isrc text, daily_delta integer)")
        db.executemany("insert into movers values (?, ?, ?)", [
            ("large", f"high{i:03}", 30) for i in range(500)
        ] + [("large", f"low{i:03}", 2) for i in range(500)] + [("small", "only", 10)])
        rows = db.execute(f"""
            with ranked as (select movers.*, {rank} as position from movers)
            select label_key, isrc from ranked where position <= ? order by label_key, position
        """, (limit,)).fetchall()
    assert len(rows) == 13
    assert rows[-1] == ("small", "only")


def test_interpolation_rejects_clipped_runs_and_accepts_real_anchors():
    sql = migration("reject_clipped_competitor_stale_runs")
    guards = sql.split("where r.anchor_date is not null", 1)[1].split("),\n  candidate_rows", 1)[0]
    guards = re.sub(r"competitor\.track_daily_streams_range_isrcs\(.*?\) earlier", "earlier", guards, flags=re.S)
    assert "p_start_date - 2, array[r.isrc]" in sql
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("create table earlier (streams_cumulative integer)")
        query = f"""
            select exists (
                select 1 from (select 0 as anchor_date, 100 as anchor_cum, 14 as stale_end, 14 as p_max_run_days,
                                      ? as stale_days) r
                cross join (select 15 as date) nxt
                where r.anchor_date is not null {guards}
            )
        """
        assert db.execute(query, (14,)).fetchone() == (1,)
        db.execute("insert into earlier values (100)")
        assert db.execute(query, (14,)).fetchone() == (0,)
        db.execute("update earlier set streams_cumulative = 99")
        assert db.execute(query, (14,)).fetchone() == (1,)
        assert db.execute(query, (13,)).fetchone() == (0,)


def test_month_packing_normalizes_old_payout_estimates_and_keeps_losslessness_check():
    sql = migration("normalize_competitor_snapshot_revenue_encoding")
    assert "new.est_revenue_total := competitor.stream_est_revenue(new.streams_cumulative)" in sql
    assert "before insert or update of streams_cumulative, est_revenue_total" in sql
    repair = sql.index("set est_revenue_total = competitor.stream_est_revenue(t.streams_cumulative)")
    verify = sql.index("t.est_revenue_total is distinct from competitor.stream_est_revenue(t.streams_cumulative)")
    assert repair < verify < sql.index("insert into competitor.track_streams_monthly")
    assert "t.date >= m and t.date < m + interval '1 month'" in sql[repair:verify]
    assert "t.est_revenue_total <> competitor.stream_est_revenue(t.streams_cumulative)" in sql[repair:verify]
    update = sql[sql.index("update competitor.track_daily_streams"):].split(";", 1)[0]
    update = update.replace("competitor.track_daily_streams t", "snapshots as t")
    update = update.replace("competitor.stream_est_revenue", "stream_est_revenue").replace("m + interval '1 month'", "(m + 30)")
    with closing(sqlite3.connect(":memory:")) as db:
        db.create_function("stream_est_revenue", 1, lambda streams: streams * 0.002)
        db.execute("create table snapshots (m integer, date integer, streams_cumulative integer, est_revenue_total numeric)")
        db.executemany("insert into snapshots values (1, ?, ?, ?)", [
            (1, 1000, 3), (2, 0, 0), (3, 1000, None), (31, 1000, 3),
        ])
        db.execute(update)
        assert db.execute("select est_revenue_total from snapshots order by date").fetchall() == [
            (2,), (0,), (None,), (3,),
        ]


def test_release_week_cache_requires_completion_and_compares_boundary_coverage():
    sql = migration("require_finished_release_week_comparisons")
    cached = sql.split("function competitor.release_week_summary_json")[1]
    assert "i.run_date = p_run_date and i.status = 'success'" in cached
    assert cached.index("if completed_at is null then return null") < cached.index("from competitor.release_week_summary_cache")
    assert "c.computed_at >= completed_at" in cached
    assert sql.count("bool_or(x.date = %1$l::date - 7) as has_split") == 4
    assert sql.count("a.has_split or (a.first_date > %1$l::date - 7") == 4
    assert sql.count("a.last_date = %1$l::date") == 4


def test_release_weeks_reject_missing_split_but_allow_a_new_release():
    sql = migration("require_finished_release_week_comparisons")
    coverage = sql.split("select coalesce(\n        a.last_date", 1)[1].split("as complete", 1)[0]
    coverage = "coalesce(a.last_date" + coverage.replace("%1$l::date", "20")
    with closing(sqlite3.connect(":memory:")) as db:
        query = f"""
            select {coverage}
            from (select ? as first_date, ? as last_date, ? as has_split) a
            cross join (select ? as release_date) t
        """
        assert db.execute(query, (6, 20, True, 0)).fetchone() == (1,)
        assert db.execute(query, (6, 20, False, 0)).fetchone() == (0,)
        assert db.execute(query, (6, 19, True, 0)).fetchone() == (0,)
        assert db.execute(query, (16, 20, False, 14)).fetchone() == (1,)
