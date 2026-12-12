import tempfile
from dataclasses import replace
import unittest
from unittest.mock import MagicMock, patch
from pathlib import Path

from scripts.sot_export_dashboards import (
    EMPTY_EXPORT_COLUMNS,
    Playlist,
    count_csv_rows,
    download_one,
    download_with_retries,
    PWTimeout,
    filter_playlists_by_keys,
    load_playlists_csv,
    can_reuse_export,
    main,
)


class ReuseExportTests(unittest.TestCase):
    def test_reuse_decision(self):
        playlist = Playlist("test", "Test", "https://example.com", False, min_rows=2)
        for rows, options, fail_on_empty, expected in (
            (2, {}, True, True),
            (None, {}, True, False),
            (1, {}, True, False),
            (0, {"min_rows": 0}, True, False),
            (0, {"min_rows": 0}, False, False),
            (0, {"min_rows": 0, "allow_empty": True}, True, True),
            (0, {"min_rows": 0, "allow_empty": True}, False, True),
            (0, {"allow_empty": True}, True, False),
        ):
            with self.subTest(rows=rows, options=options, fail_on_empty=fail_on_empty):
                self.assertEqual(can_reuse_export(rows, replace(playlist, **options), fail_on_empty), expected)

    def run_exports(self, td, skip_existing=True):
        config = Path(td) / "playlists.csv"
        config.write_text(
            "playlist_key,display_name,dashboard_url,is_catalog,min_rows\n"
            "good,Good,https://example.com/good,false,1\n"
            "bad,Bad,https://example.com/bad,false,1\n",
            encoding="utf-8",
        )
        argv = ["export", "--config", str(config), "--out-dir", td, "--fail-on-empty"]
        if skip_existing:
            argv.append("--skip-existing")
        with patch("sys.argv", argv), patch("scripts.sot_export_dashboards.utc_date_parts", return_value=("2026", "11", "26")):
            main()

    def test_all_reused_without_browser(self):
        with tempfile.TemporaryDirectory() as td:
            folder = Path(td) / "2026/11/26"
            folder.mkdir(parents=True)
            for key in ("good", "bad"):
                (folder / f"{key}.csv").write_text("isrc,name\nA,Track\n", encoding="utf-8")
            with patch("scripts.sot_export_dashboards.sync_playwright") as browser:
                self.run_exports(td)
            browser.assert_not_called()

    def test_validate_existing_checks_requested_historical_export_directory_without_browser(self):
        with tempfile.TemporaryDirectory() as td:
            folder = Path(td) / "2026/11/25"
            folder.mkdir(parents=True)
            for key in ("good", "bad"):
                (folder / f"{key}.csv").write_text("isrc,name\nA,Track\n", encoding="utf-8")
            config = Path(td) / "playlists.csv"
            config.write_text(
                "playlist_key,display_name,dashboard_url,is_catalog,min_rows\n"
                "good,Good,https://example.com/good,false,1\n"
                "bad,Bad,https://example.com/bad,false,1\n", encoding="utf-8",
            )
            argv = ["export", "--config", str(config), "--out-dir", td, "--fail-on-empty",
                    "--validate-existing", "--run-date", "2026-11-25"]
            with patch("sys.argv", argv), patch("scripts.sot_export_dashboards.sync_playwright") as browser:
                main()
            browser.assert_not_called()

    def test_live_export_refuses_a_historical_date(self):
        with tempfile.TemporaryDirectory() as td:
            config = Path(td) / "playlists.csv"
            config.write_text(
                "playlist_key,display_name,dashboard_url,is_catalog,min_rows\n"
                "good,Good,https://example.com/good,false,1\n",
                encoding="utf-8",
            )
            argv = ["export", "--config", str(config), "--out-dir", td,
                    "--run-date", "2026-11-25"]
            with patch("sys.argv", argv), patch(
                "scripts.sot_export_dashboards.utc_date_parts", return_value=("2026", "11", "26")
            ), patch("scripts.sot_export_dashboards.sync_playwright") as browser:
                with self.assertRaisesRegex(SystemExit, "UTC date changed before live export"):
                    main()
            browser.assert_not_called()

    def test_bad_missing_and_unreadable_files_download_and_second_pass_still_runs(self):
        for content in ("isrc,name\n", None, b"\xff"):
            with self.subTest(content=content), tempfile.TemporaryDirectory() as td:
                folder = Path(td) / "2026/11/26"
                folder.mkdir(parents=True)
                (folder / "good.csv").write_text("isrc,name\nA,Track\n", encoding="utf-8")
                if content is not None:
                    (folder / "bad.csv").write_bytes(content.encode() if isinstance(content, str) else content)
                calls = []

                def download(page, playlist, path):
                    calls.append(playlist.key)
                    if len(calls) == 1:
                        return False, "download_timeout"
                    path.write_text("isrc,name\nB,Track\n", encoding="utf-8")
                    return True, "downloaded"

                with patch("scripts.sot_export_dashboards.sync_playwright"), patch(
                    "scripts.sot_export_dashboards.is_logged_out", return_value=False
                ), patch("scripts.sot_export_dashboards.download_with_retries", side_effect=download), patch(
                    "scripts.sot_export_dashboards.time.sleep"
                ):
                    self.run_exports(td)
                self.assertEqual(calls, ["bad", "bad"])

    def test_mid_export_logout_reauthenticates_and_retries_same_dashboard(self):
        with tempfile.TemporaryDirectory() as td:
            attempts = []

            def download(page, playlist, path):
                attempts.append(playlist.key)
                if len(attempts) == 1:
                    return False, "logged_out"
                path.write_text("isrc,name\nA,Track\n", encoding="utf-8")
                return True, "downloaded"

            with patch("scripts.sot_export_dashboards.sync_playwright") as browser, patch(
                "scripts.sot_export_dashboards.is_logged_out", return_value=False
            ), patch("scripts.sot_export_dashboards.download_one", side_effect=download), patch(
                "scripts.sot_export_dashboards.ensure_logged_in", return_value=True
            ) as login, patch("scripts.sot_export_dashboards.time.sleep"):
                self.run_exports(td, skip_existing=False)
            page = browser.return_value.__enter__.return_value.chromium.launch.return_value.new_context.return_value.new_page.return_value
            self.assertEqual(attempts, ["good", "good", "bad"])
            login.assert_called_once()
            page.reload.assert_not_called()

    def test_default_downloads_every_playlist_even_when_files_exist(self):
        with tempfile.TemporaryDirectory() as td:
            folder = Path(td) / "2026/11/26"
            folder.mkdir(parents=True)
            for key in ("good", "bad"):
                (folder / f"{key}.csv").write_text("isrc,name\nA,Track\n", encoding="utf-8")
            with patch("scripts.sot_export_dashboards.sync_playwright"), patch(
                "scripts.sot_export_dashboards.is_logged_out", return_value=False
            ), patch("scripts.sot_export_dashboards.download_with_retries", return_value=(True, "downloaded")) as download, patch(
                "scripts.sot_export_dashboards.time.sleep"
            ):
                self.run_exports(td, skip_existing=False)
            self.assertEqual([call.args[1].key for call in download.call_args_list], ["good", "bad"])

    def test_second_pass_can_reauthenticate_after_transient_login_failure(self):
        with tempfile.TemporaryDirectory() as td:
            attempts = []

            def download(page, playlist, path):
                attempts.append(playlist.key)
                if playlist.key == "good" and attempts.count("good") < 3:
                    return False, "logged_out"
                path.write_text("isrc,name\nA,Track\n", encoding="utf-8")
                return True, "downloaded"

            with patch("scripts.sot_export_dashboards.sync_playwright"), patch(
                "scripts.sot_export_dashboards.is_logged_out", return_value=False
            ), patch("scripts.sot_export_dashboards.download_one", side_effect=download), patch(
                "scripts.sot_export_dashboards.ensure_logged_in", side_effect=[False, True]
            ) as login, patch("scripts.sot_export_dashboards.time.sleep"):
                self.run_exports(td, skip_existing=False)
            self.assertEqual(attempts, ["good", "bad", "good", "good"])
            self.assertEqual(login.call_count, 2)


class DatedExportTests(unittest.TestCase):
    def test_historical_validation_reads_only_requested_date_without_browser(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            config = root / "config.csv"
            config.write_text(
                "playlist_key,display_name,dashboard_url,is_catalog,min_rows,allow_empty\n"
                "a,A,https://example.com/a,false,1,false\n"
                "b,B,https://example.com/b,false,,true\n", encoding="utf-8",
            )
            saved = root / "2026/11/25"
            saved.mkdir(parents=True)
            (saved / "a.csv").write_text("isrc,name\nA,Track\n", encoding="utf-8")
            allowed_empty = saved / "b.csv"
            allowed_empty.write_text("isrc,name\n", encoding="utf-8")
            argv = ["export", "--config", str(config), "--out-dir", td,
                    "--run-date", "2026-11-25", "--validate-existing"]
            with patch("sys.argv", argv), patch(
                "scripts.sot_export_dashboards.utc_date_parts", return_value=("2026", "11", "26")
            ), patch("scripts.sot_export_dashboards.sync_playwright") as browser:
                main()
                allowed_empty.write_bytes(b"")
                with self.assertRaisesRegex(SystemExit, "Invalid saved exports: b"):
                    main()
            browser.assert_not_called()
            self.assertFalse((root / "2026/11/26").exists())


class TargetedExportTests(unittest.TestCase):
    def test_filters_to_requested_playlist(self):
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

        self.assertEqual([playlist.key for playlist in filtered], ["musicup_releases"])


class EmptyExportTests(unittest.TestCase):
    def test_navigation_timeout_is_retried_then_succeeds(self):
        page = MagicMock()
        with patch("scripts.sot_export_dashboards.download_one", side_effect=[PWTimeout("navigation"), (True, "downloaded")]) as attempt, patch("scripts.sot_export_dashboards.time.sleep"):
            self.assertEqual(download_with_retries(page, None, Path("unused.csv")), (True, "downloaded"))
        self.assertEqual(attempt.call_count, 2)

    def test_persistent_timeout_returns_failure_after_bounded_retries(self):
        page = MagicMock()
        page.reload.side_effect = PWTimeout("reload")
        with patch("scripts.sot_export_dashboards.MAX_EXPORT_RETRIES", 2), patch("scripts.sot_export_dashboards.download_one", side_effect=PWTimeout("navigation")) as attempt, patch("scripts.sot_export_dashboards.time.sleep"):
            self.assertEqual(download_with_retries(page, None, Path("unused.csv")), (False, "failed_after_retries:page_timeout"))
        self.assertEqual(attempt.call_count, 2)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "empty.csv"
        self.page = MagicMock()
        self.page.url = "https://www.spotontrack.com/dashboard/91"
        self.page.get_by_role.return_value.is_visible.return_value = True
        self.page.locator.return_value.count.return_value = 0
        self.playlist = Playlist("tps_emubands", "TPS EmuBands", self.page.url, False, allow_empty=True)
        sleeper = patch("scripts.sot_export_dashboards.time.sleep")
        sleeper.start()
        self.addCleanup(sleeper.stop)

    def test_confirmed_empty_writes_header_without_waiting_for_export(self):
        with patch("scripts.sot_export_dashboards.wait_for_export_button") as wait:
            self.assertEqual(download_one(self.page, self.playlist, self.path), (True, "confirmed_empty_dashboard"))
        wait.assert_not_called()
        self.assertEqual(count_csv_rows(self.path), 0)
        self.assertEqual(self.path.read_text().strip(), ",".join(EMPTY_EXPORT_COLUMNS))
        self.page.get_by_role.assert_called_with("heading", name="No items in this dashboard", exact=True)
        self.page.expect_download.assert_not_called()

    def test_missing_button_without_empty_state_fails_without_overwriting(self):
        self.page.get_by_role.return_value.is_visible.return_value = False
        self.path.write_text("previous export")
        with patch("scripts.sot_export_dashboards.wait_for_export_button", return_value=False):
            self.assertEqual(download_one(self.page, self.playlist, self.path), (False, "export_button_not_visible"))
        self.assertEqual(self.path.read_text(), "previous export")

    def test_track_rows_contradict_empty_heading(self):
        self.page.locator.return_value.count.return_value = 2
        with patch("scripts.sot_export_dashboards.wait_for_export_button", return_value=False):
            self.assertFalse(download_one(self.page, self.playlist, self.path)[0])
        self.assertFalse(self.path.exists())

    def test_unapproved_catalog_and_minimum_row_playlists_fail(self):
        for options in ({}, {"is_catalog": True, "allow_empty": True}, {"min_rows": 1, "allow_empty": True}):
            with self.subTest(options=options):
                fields = {"is_catalog": False, **options}
                playlist = Playlist("test", "Test", self.page.url, **fields)
                self.assertEqual(download_one(self.page, playlist, self.path), (False, "empty_dashboard_not_allowed"))
                self.assertFalse(self.path.exists())

    def test_logged_out_page_is_never_accepted_as_empty(self):
        self.page.url = "https://www.spotontrack.com/login"
        self.assertEqual(download_one(self.page, self.playlist, self.path), (False, "logged_out"))
        self.assertFalse(self.path.exists())

    def test_late_empty_state_is_recognized_after_wait(self):
        self.page.get_by_role.return_value.is_visible.side_effect = [False, True]
        with patch("scripts.sot_export_dashboards.wait_for_export_button", return_value=False):
            self.assertEqual(download_one(self.page, self.playlist, self.path), (True, "confirmed_empty_dashboard"))

    def test_populated_allowlisted_dashboard_still_downloads(self):
        self.page.get_by_role.return_value.is_visible.return_value = False
        download = self.page.expect_download.return_value.__enter__.return_value.value
        download.save_as.side_effect = lambda path: Path(path).write_text("isrc,name\nTEST,Track\n")
        with patch("scripts.sot_export_dashboards.wait_for_export_button", return_value=True), patch(
            "scripts.sot_export_dashboards.click_export_csv", return_value=True
        ):
            self.assertEqual(download_one(self.page, self.playlist, self.path), (True, "downloaded"))
        self.assertEqual(count_csv_rows(self.path), 1)

    def test_only_confirmed_distributor_exemptions_are_configured(self):
        config = Path(__file__).resolve().parents[2] / "config" / "playlists.csv"
        playlists = load_playlists_csv(str(config))
        self.assertEqual({p.key for p in playlists if p.allow_empty}, {"fh_offstep", "tps_emubands", "ghr_emubands", "sonomo"})
        self.assertFalse(any(p.allow_empty for p in playlists if p.is_catalog))


if __name__ == "__main__":
    unittest.main()
