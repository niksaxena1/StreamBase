import csv
import sys
from datetime import date, timedelta
from pathlib import Path

import pytest

import ingest_exports_to_supabase as ingest
from streambase_catchup import OWN_SMOOTH_AND_RECOMPUTE


RUN_DATE = date(2026, 12, 12)
ISRC = "USABC2600001"
ALIAS = "USABC2600002"
OTHER = "USABC2600003"
STANDARD_HEADER = ["isrc", "name", "release_date", "spotify_streams_total"]
APPLY = "spotibase_apply_own_export"


class FakePostgrest:
    def __init__(self):
        self.run = None
        self.run_patches = []
        self.warnings = []
        self.aliases = []
        self.previous = []
        self.previous_count = None
        self.history = []
        self.calls = []
        self.upserts = []
        self.fail = set()

    def select(self, table, columns, filters):
        if table == "ingestion_runs":
            return [self.run] if self.run else []
        if table == "playlist_daily_stats" and self.previous_count is not None:
            return [{"track_count": self.previous_count}]
        return []

    def select_all(self, table, columns, filters, **kwargs):
        if table in self.fail:
            raise RuntimeError(f"{table} unavailable")
        return self.aliases if table == "isrc_aliases" else []

    def rpc_all(self, name, params, *, order):
        assert order
        self.calls.append((name, params))
        if name in self.fail:
            raise RuntimeError(f"{name} unavailable")
        if name == "track_daily_streams_range":
            return self.previous
        assert name == "track_daily_streams_range_isrcs"
        return [row for row in self.history if params["p_start"] <= row["date"] <= params["p_end"]]

    def rpc(self, name, params=None):
        self.calls.append((name, params))
        if name in self.fail:
            raise RuntimeError(f"{name} unavailable")
        if name == APPLY:
            return {key: [] for key in params["p_playlists"]}
        if name == OWN_SMOOTH_AND_RECOMPUTE:
            return []

    def insert(self, table, rows):
        if table == "ingestion_runs":
            self.run = dict(rows[0], id="run")
            return [self.run]
        assert table == "ingestion_warnings"
        self.warnings.extend(rows)

    def delete(self, table, filters):
        assert table == "ingestion_warnings"
        self.warnings.clear()

    def upsert(self, table, rows, on_conflict):
        self.upserts.append((table, rows, on_conflict))
        assert table in {"playlists", "raw_exports", "playlist_daily_stats"}

    def patch(self, table, data, filters):
        assert table == "ingestion_runs"
        self.run_patches.append(data)
        self.run.update(data)

    @property
    def applications(self):
        return [payload for name, payload in self.calls if name == APPLY]


@pytest.fixture
def pipeline(monkeypatch, tmp_path):
    pg = FakePostgrest()
    exports = tmp_path / "exports"
    day_dir = exports / "2026" / "12" / "12"
    day_dir.mkdir(parents=True)
    playlists = [ingest.Playlist("releases", "Releases", True, "Catalog", "", min_rows=1)]

    def write(key, pairs, header=STANDARD_HEADER):
        with (day_dir / f"{key}.csv").open("w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(header)
            writer.writerows((isrc, "Example track", "", streams) for isrc, streams in pairs)

    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("SUPABASE_URL", "https://offline.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "fake-key")
    monkeypatch.setattr(sys, "argv", ["ingest", "--exports-dir", str(exports), "--run-date", RUN_DATE.isoformat()])
    monkeypatch.setattr(ingest, "Postgrest", lambda **kwargs: pg)
    monkeypatch.setattr(ingest, "load_playlists_csv", lambda path: playlists.copy())
    monkeypatch.setattr(ingest, "refresh_own_home_snapshots", lambda *args: None)
    monkeypatch.setattr(ingest, "notify_web_revalidate", lambda: None)
    return pg, playlists, day_dir, write


@pytest.mark.parametrize("header", [
    ["ISRC", "name", "release_date", "spotify_streams_total"],
    ["isrc", "name", "release_date", "wrong_count_header"],
])
def test_rejects_full_export_with_wrong_headers(pipeline, header):
    pg, _, _, write = pipeline
    write("releases", [(ISRC, 3100), (OTHER, 100)], header)
    with pytest.raises(ValueError, match="invalid CSV header"):
        ingest.main()
    assert pg.run["status"] == "failed"
    assert not pg.applications


@pytest.mark.parametrize("content", [b"", b"isrc\n", b"isrc,name,release_date,spotify_streams_total\n,,,\n"])
def test_invalid_empty_export_cannot_clear_allowlisted_playlist(pipeline, content):
    pg, playlists, day_dir, write = pipeline
    playlists.append(ingest.Playlist("distro", "Distro", False, "Distro", "", allow_empty=True))
    write("releases", [(ISRC, 3100)])
    (day_dir / "distro.csv").write_bytes(content)
    with pytest.raises(ValueError, match="distro:"):
        ingest.main()
    assert not pg.applications


def test_verified_header_only_export_reconciles_empty_playlist(pipeline):
    pg, playlists, _, write = pipeline
    playlists.append(ingest.Playlist("distro", "Distro", False, "Distro", "", allow_empty=True))
    write("releases", [(ISRC, 0)])
    write("distro", [])
    ingest.main()
    assert pg.applications[0]["p_playlists"] == {"releases": [ISRC], "distro": []}
    assert pg.applications[0]["p_streams"] == {ISRC: 0}
    assert pg.run["status"] == "success"


def test_export_application_sends_membership_snapshot_to_atomic_reconciler(pipeline):
    pg, _, _, write = pipeline
    write("releases", [(ISRC, 3100)])

    ingest.main()

    assert len(pg.applications) == 1
    assert pg.applications[0]["p_playlists"] == {"releases": [ISRC]}
    assert not any(table == "playlist_memberships" for table, *_ in pg.upserts)


def test_atomic_export_reconciler_retracts_day_changes_and_preserves_later_membership_days():
    sql_path = Path(__file__).resolve().parents[2] / "supabase/migrations/20261213010001_apply_own_export_atomically.sql"
    sql = sql_path.read_text(encoding="utf-8")
    body = sql.split("AS $fn$", 1)[1].split("$fn$;", 1)[0]

    assert "PERFORM pg_advisory_xact_lock(hashtext('streambase:own-export'))" in body
    assert "SELECT min(r.run_date) INTO v_next" in body
    assert "FOR UPDATE" in body
    assert "IF v_member.valid_from = p_date THEN" in body
    assert "DELETE FROM public.playlist_memberships WHERE id = v_member.id" in body
    assert "UPDATE public.playlist_memberships SET valid_to = p_date - 1" in body
    assert "VALUES (v_playlist.key, v_member.isrc, v_resume, v_member.valid_to)" in body


def test_own_ingest_uses_atomic_smoothing_and_stats_recompute_rpc(pipeline):
    pg, _, _, write = pipeline
    write("releases", [(ISRC, 3100)])

    ingest.main()

    names = [name for name, _ in pg.calls]
    assert OWN_SMOOTH_AND_RECOMPUTE in names
    assert "spotibase_smooth_catchups" not in names
    assert "spotibase_recompute_playlist_daily_stats_cascade" not in names


def test_atomic_smoothing_rpc_commits_recompute_with_the_override_transaction():
    sql_path = Path(__file__).resolve().parents[2] / "supabase/migrations/20261213010002_smooth_own_catchups_and_recompute.sql"
    sql = sql_path.read_text(encoding="utf-8")
    body = sql.split("AS $fn$", 1)[1].split("$fn$;", 1)[0]

    smoothing = body.index("FROM public.spotibase_smooth_catchups(")
    cascade = body.index("PERFORM public.spotibase_recompute_playlist_daily_stats_cascade")
    assert smoothing < cascade
    assert "IF v_start IS NOT NULL THEN" in body
    assert "PERFORM pg_advisory_xact_lock(hashtext('streambase:own-export'))" in body
    assert "REVOKE ALL ON FUNCTION public.spotibase_smooth_own_catchups_and_recompute" in sql


@pytest.mark.parametrize("valid_total", [0, 3100])
@pytest.mark.parametrize("blank_first", [False, True])
def test_numeric_alias_observation_wins_over_blank_in_any_order(pipeline, valid_total, blank_first):
    pg, playlists, _, write = pipeline
    pg.aliases = [{"old_isrc": ALIAS, "canonical_isrc": ISRC}]
    pg.previous = [{"isrc": ISRC, "streams_cumulative": 3000}]
    playlists.append(ingest.Playlist("ext", "Ext", True, "Catalog", "", min_rows=1))
    observations = [(ISRC, valid_total), (ALIAS, "")]
    if blank_first:
        observations.reverse()
    write("releases", [observations[0]])
    write("ext", [observations[1]])
    ingest.main()
    assert pg.applications[0]["p_streams"] == {ISRC: valid_total}
    assert pg.applications[0]["p_missing"] == []


def test_failed_alias_read_prevents_identity_writes(pipeline):
    pg, _, _, write = pipeline
    write("releases", [(ALIAS, 3100)])
    pg.fail.add("isrc_aliases")
    with pytest.raises(RuntimeError, match="isrc_aliases unavailable"):
        ingest.main()
    assert not pg.applications
    assert pg.run["status"] == "failed"


def test_blank_rerun_requests_deletion_only_for_explicitly_missing_snapshot(pipeline):
    pg, playlists, _, write = pipeline
    playlists.append(ingest.Playlist("skipped_distro", "Skipped", False, "Distro", ""))
    pg.previous = [{"isrc": ISRC, "streams_cumulative": 3000}, {"isrc": OTHER, "streams_cumulative": 0}]
    write("releases", [(ISRC, 3100), (OTHER, 0)])
    ingest.main()
    write("releases", [(ISRC, ""), (OTHER, "")])
    ingest.main()
    assert pg.applications[1]["p_missing"] == [ISRC]
    assert pg.applications[1]["p_streams"] == {OTHER: 0}
    assert pg.applications[1]["p_playlists"] == {"releases": [ISRC, OTHER]}
    assert {w["code"] for w in pg.warnings} >= {"catalog_missing_stream_snapshots", "missing_export"}


def test_stale_baseline_excludes_replay_day_and_future_and_uses_elapsed_days(pipeline):
    pg, _, _, write = pipeline
    write("releases", [(ISRC, 3000)])
    pg.previous = [{"isrc": ISRC, "streams_cumulative": 3000}]
    pg.history = [
        {"isrc": ISRC, "date": (RUN_DATE - timedelta(days=days)).isoformat(), "streams_cumulative": value}
        for days, value in [(8, 2930), (5, 2960), (1, 3000)]
    ]
    ingest.main()
    pg.history.extend([
        {"isrc": ISRC, "date": RUN_DATE.isoformat(), "streams_cumulative": 3000},
        {"isrc": ISRC, "date": (RUN_DATE + timedelta(days=1)).isoformat(), "streams_cumulative": 3990},
    ])
    ingest.main()
    warnings = [w for w in pg.warnings if w["code"] == "individual_tracks_stale"]
    assert warnings[0]["details_json"]["affected_tracks"][0]["avg_daily_7d"] == 10
    assert [params["p_end"] for name, params in pg.calls if name == "track_daily_streams_range_isrcs"] == [
        "2026-12-11", "2026-12-11",
    ]


@pytest.mark.parametrize("guard", ["min_rows", "track_count swing"])
def test_integrity_abort_finishes_failed_attempt(pipeline, guard):
    pg, playlists, _, write = pipeline
    pg.run = {"id": "run", "status": "success", "finished_at": "old"}
    if guard == "min_rows":
        write("releases", [(ISRC, 100), (ISRC, 100)])
        # Physical row count passes, but there is only one usable track.
        playlists[0] = ingest.Playlist("releases", "Releases", True, "Catalog", "", min_rows=2)
    else:
        write("releases", [(ISRC, 100)])
        pg.previous_count = 10
    with pytest.raises(ValueError, match=guard):
        ingest.main()
    assert pg.run_patches[0]["finished_at"] is None
    assert pg.run["status"] == "failed" and pg.run["finished_at"] not in (None, "old")
    assert not pg.applications
