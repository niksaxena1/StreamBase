import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import Mock

import pytest
import requests

from scripts import ingest_competitor_exports_to_supabase as ingest

from scripts.ingest_competitor_exports_to_supabase import (
    COMPETITOR_TABLES,
    build_playlist_stats_row,
    date_batches,
    filter_playlists_by_keys,
    load_playlists_csv,
    normalize_competitor_analytics,
    parse_release_date,
    preserve_track_first_seen,
    plan_membership_changes,
    has_complete_playlist_coverage,
    has_complete_run_coverage,
)

def test_large_competitor_playlist_keeps_lookup_urls_bounded():
    isrcs = [f"USABC{i:07d}" for i in range(4891)]
    tracks = {isrc: {"first_seen": "2026-12-12"} for isrc in isrcs}
    pg = Mock()

    def select(table, columns, filters, *, order):
        target = requests.Request("GET", f"https://example.invalid/rest/v1/{table}",
                                  params={"select": columns, "order": order}).prepare().path_url
        assert len(target) + len(filters) < 8192
        if isrcs[-1] in filters and table == "playlist_memberships":
            return [{"isrc": isrcs[-1], "valid_from": "2026-12-01"}]
        return []

    pg.select_all.side_effect = select
    ingest.load_track_first_seen(pg, tracks, isrcs)
    assert tracks[isrcs[-1]]["first_seen"] == "2026-12-01"
    assert pg.select_all.call_count == 50


def test_competitor_historical_import_stops_before_writes_if_a_later_run_exists(monkeypatch, tmp_path):
    (tmp_path / "2026/12/11").mkdir(parents=True)
    monkeypatch.setenv("SUPABASE_URL", "https://example.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "fixture")
    monkeypatch.setattr("sys.argv", ["ingest", "--run-date", "2026-12-11", "--exports-dir", str(tmp_path)])
    monkeypatch.setattr(ingest, "utc_today", lambda: date(2026, 12, 13))
    monkeypatch.setattr(ingest, "load_playlists_csv", Mock(return_value=[]))
    pg = Mock()
    pg.select.return_value = [{"run_date": "2026-12-12"}]
    monkeypatch.setattr(ingest, "Postgrest", Mock(return_value=pg))
    with pytest.raises(SystemExit, match="newer ingestion attempt"):
        ingest.main()
    pg.select.assert_called_once_with("ingestion_runs", "run_date", "run_date=gt.2026-12-11&limit=1")
    assert len(pg.mock_calls) == 1


@pytest.mark.parametrize("targeted", [False, True])
def test_competitor_retry_checks_export_coverage_even_when_stats_use_same_run_id(monkeypatch, tmp_path, targeted):
    run_date = date(2026, 12, 12)
    day = tmp_path / "2026/12/12"
    day.mkdir(parents=True)
    (day / "a.csv").write_text("isrc,name,spotify_streams_total\nUSABC2600001,Track,100\n", encoding="utf-8")
    config = tmp_path / "config.csv"
    config.write_text(
        "playlist_key,display_name,label_key,is_catalog,playlist_type,dashboard_url\n"
        "a,Alpha,alpha,true,Competitor,https://example.invalid/a\n"
        "b,Beta,beta,true,Competitor,https://example.invalid/b\n", encoding="utf-8",
    )
    args = ["ingest", "--run-date", str(run_date), "--exports-dir", str(tmp_path), "--config", str(config)]
    monkeypatch.setattr("sys.argv", args + (["--only-playlist-keys", "a"] if targeted else []))
    monkeypatch.setattr(ingest, "utc_today", lambda: run_date)
    monkeypatch.setenv("SUPABASE_URL", "https://example.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "fixture")
    pg = Mock()
    pg.select.side_effect = lambda table, *_: [{"id": 7, "status": "success"}] if table == "ingestion_runs" else []
    pg.select_all.side_effect = lambda table, *_args, **_kwargs: (
        [{"playlist_key": "a", "source_run_id": 7}] + (
            [] if targeted else [{"playlist_key": "b", "source_run_id": 7}]
        ) if table == "playlist_daily_stats" else []
    )
    monkeypatch.setattr(ingest, "Postgrest", Mock(return_value=pg))
    monkeypatch.setattr(ingest, "load_stream_payout_usd", Mock(return_value=0.002))
    monkeypatch.setattr(ingest, "upsert_daily_streams", Mock())
    normalize = Mock()
    monkeypatch.setattr(ingest, "normalize_competitor_analytics", normalize)
    if targeted:
        ingest.main()
    else:
        with pytest.raises(SystemExit, match="incomplete"):
            ingest.main()
    normalize.assert_not_called()
    assert pg.patch.call_args.args[1]["status"] == "failed"


class CompetitorIngestTests(unittest.TestCase):
    def test_import_preserves_earliest_observation_and_keeps_new_tracks_on_run_date(self):
        rows = {
            "AA1": {"isrc": "AA1", "first_seen": "2026-12-12", "last_seen": "2026-12-12"},
            "BB2": {"isrc": "BB2", "first_seen": "2026-12-12", "last_seen": "2026-12-12"},
        }
        preserve_track_first_seen(
            rows,
            [{"isrc": "AA1", "first_seen": "2026-12-10"}],
            [{"isrc": "AA1", "valid_from": "2026-12-09"}],
        )
        self.assertEqual(rows["AA1"]["first_seen"], "2026-12-09")
        self.assertEqual(rows["BB2"]["first_seen"], "2026-12-12")

    def test_same_day_membership_addition_is_retracted_and_older_membership_closes(self):
        same_day = {"id": 1, "isrc": "NEW", "valid_from": "2026-12-12"}
        old = {"id": 2, "isrc": "OLD", "valid_from": "2026-12-11"}
        added, close_rows, retract_rows = plan_membership_changes(
            [same_day, old], set(), date(2026, 12, 12)
        )
        self.assertEqual(added, set())
        self.assertEqual(close_rows, [old])
        self.assertEqual(retract_rows, [same_day])

    def test_complete_empty_playlist_coverage_is_a_real_complete_day(self):
        self.assertTrue(has_complete_playlist_coverage({"empty", "active"}, {"empty", "active"}))
        self.assertFalse(has_complete_playlist_coverage({"empty", "active"}, {"active"}))

    def test_forced_rerun_requires_coverage_from_this_ingestion_run(self):
        expected = {"p", "q"}
        old_same_day_stats = [
            {"playlist_key": "p", "source_run_id": 21},
            {"playlist_key": "q", "source_run_id": 21},
        ]
        this_run_stats = [
            {"playlist_key": "p", "source_run_id": 22},
            {"playlist_key": "q", "source_run_id": 21},
        ]

        self.assertFalse(has_complete_run_coverage(expected, old_same_day_stats, 22))
        self.assertFalse(has_complete_run_coverage(expected, this_run_stats, 22))
        self.assertTrue(has_complete_run_coverage(
            expected,
            [*this_run_stats, {"playlist_key": "q", "source_run_id": 22}],
            22,
        ))

    def test_current_run_can_confirm_a_truly_empty_playlist(self):
        self.assertTrue(has_complete_run_coverage(
            {"empty", "active"},
            [
                {"playlist_key": "empty", "source_run_id": 22},
                {"playlist_key": "active", "source_run_id": 22},
            ],
            22,
        ))

    def test_load_competitor_playlists_csv_includes_label_key(self):
        with tempfile.TemporaryDirectory() as td:
            csv_path = Path(td) / "competitor_playlists.csv"
            csv_path.write_text(
                "playlist_key,display_name,label_key,is_catalog,playlist_type,dashboard_url\n"
                "paraiso_releases,Paraíso Releases,paraiso,true,Competitor,https://example.com/dashboard\n",
                encoding="utf-8",
            )

            rows = load_playlists_csv(str(csv_path))

        self.assertEqual(rows[0].playlist_key, "paraiso_releases")
        self.assertEqual(rows[0].label_key, "paraiso")

    def test_competitor_ingest_targets_competitor_tables(self):
        self.assertEqual(
            COMPETITOR_TABLES,
            {
                "tracks": "competitor.tracks",
                "track_daily_streams": "competitor.track_daily_streams",
                "playlist_memberships": "competitor.playlist_memberships",
                "playlist_daily_stats": "competitor.playlist_daily_stats",
            },
        )

    def test_filters_to_requested_competitor_playlist(self):
        with tempfile.TemporaryDirectory() as td:
            csv_path = Path(td) / "competitor_playlists.csv"
            csv_path.write_text(
                "playlist_key,display_name,label_key,is_catalog,playlist_type,dashboard_url\n"
                "musicup_releases,MusicUp Releases,musicup,true,Competitor,https://example.com/musicup\n"
                "paraiso_releases,Paraiso Releases,paraiso,true,Competitor,https://example.com/paraiso\n",
                encoding="utf-8",
            )
            playlists = load_playlists_csv(str(csv_path))

        filtered = filter_playlists_by_keys(playlists, {"musicup_releases"})

        self.assertEqual([playlist.playlist_key for playlist in filtered], ["musicup_releases"])

    def test_build_playlist_stats_row_sums_streams(self):
        row = build_playlist_stats_row(
            run_date="2026-05-17",
            playlist_key="paraiso_releases",
            streams_by_isrc={"AA1": 100, "BB2": 300},
            all_isrcs={"AA1", "BB2", "CC3"},
            previous_total=250,
            source_run_id=7,
        )

        self.assertEqual(row["track_count"], 3)
        self.assertEqual(row["total_streams_cumulative"], 400)
        self.assertEqual(row["daily_streams_net"], 150)
        self.assertEqual(row["missing_streams_track_count"], 1)
        self.assertEqual(row["source_run_id"], 7)

    def test_first_playlist_snapshot_uses_zero_daily_streams(self):
        row = build_playlist_stats_row(
            run_date="2026-08-12",
            playlist_key="musicup_releases",
            streams_by_isrc={"AA1": 100, "BB2": 300},
            all_isrcs={"AA1", "BB2"},
            previous_total=None,
            source_run_id=88,
        )

        self.assertEqual(row["total_streams_cumulative"], 400)
        self.assertEqual(row["daily_streams_net"], 0)

    def test_parse_release_date_keeps_valid_iso_dates(self):
        self.assertEqual(parse_release_date("2026-05-27"), "2026-05-27")

    def test_parse_release_date_drops_invalid_source_placeholders(self):
        self.assertIsNone(parse_release_date("0000-01-01"))
        self.assertIsNone(parse_release_date(""))

    def test_date_batches_cover_range_without_overlap(self):
        self.assertEqual(
            date_batches(date(2026, 8, 1), date(2026, 8, 8), 3),
            [
                (date(2026, 8, 1), date(2026, 8, 3)),
                (date(2026, 8, 4), date(2026, 8, 6)),
                (date(2026, 8, 7), date(2026, 8, 8)),
            ],
        )

    def test_normalization_recomputes_only_current_day_without_new_overrides(self):
        class FakePostgrest:
            def __init__(self):
                self.calls = []

            def rpc(self, name, params):
                self.calls.append((name, params))
                if name == "spotibase_reconcile_auto_overrides":
                    return 0
                if name == "spotibase_interpolate_stale_streams":
                    return [{"overrides_written": 0, "tracks_affected": 0}]
                if name == "spotibase_rebase_downward_revisions":
                    return [{"overrides_written": 0, "tracks_affected": 0}]
                if name == "spotibase_recompute_playlist_daily_stats_cascade":
                    return 1
                return 12

        pg = FakePostgrest()
        result = normalize_competitor_analytics(pg, date(2026, 8, 13))

        self.assertEqual(result["recompute_start"], "2026-08-13")
        self.assertIn(
            (
                "spotibase_recompute_playlist_daily_stats_cascade",
                {"p_start_date": "2026-08-13", "p_end_date": "2026-08-13"},
            ),
            pg.calls,
        )

    def test_normalization_cascades_from_lookback_when_overrides_are_written(self):
        class FakePostgrest:
            def __init__(self):
                self.calls = []

            def rpc(self, name, params):
                self.calls.append((name, params))
                if name == "spotibase_interpolate_stale_streams":
                    return [{"overrides_written": 20, "tracks_affected": 10}]
                if name == "spotibase_recompute_playlist_daily_stats_cascade":
                    return 15
                return 100

        pg = FakePostgrest()
        result = normalize_competitor_analytics(pg, date(2026, 8, 13))

        self.assertEqual(result["recompute_start"], "2026-07-30")
        # refresh_artist_daily_stats is retired (artist series are computed on demand).
        self.assertFalse([call for call in pg.calls if call[0] == "refresh_artist_daily_stats"])


if __name__ == "__main__":
    unittest.main()
