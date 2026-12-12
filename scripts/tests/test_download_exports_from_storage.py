import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import requests

from scripts.download_exports_from_storage import main


class DownloadExportsTests(unittest.TestCase):
    def test_partial_download_reports_only_saved_files_and_uses_auth(self):
        with tempfile.TemporaryDirectory() as td:
            output = Path(td) / "output"
            ok = Mock(status_code=200, content=b"isrc,name\nA,Track\n")
            missing = Mock(status_code=404)
            argv = ["download", "--date", "2026-11-26", "--exports-dir", td,
                    "--playlist-keys", "good,missing,error", "--github-output", str(output), "--authenticated"]
            with patch("sys.argv", argv), patch.dict(os.environ, {
                "SUPABASE_URL": "https://example.invalid", "SUPABASE_SERVICE_ROLE_KEY": "test-key",
                "SUPABASE_STORAGE_BUCKET": "private-exports", "SUPABASE_STORAGE_PREFIX": "own",
            }), patch("scripts.download_exports_from_storage.requests.get", side_effect=[ok, missing, requests.ConnectionError("offline")]) as get:
                main()
            self.assertEqual(output.read_text(), "restored=1\n")
            self.assertEqual((Path(td) / "2026/11/26/good.csv").read_bytes(), ok.content)
            self.assertFalse((Path(td) / "2026/11/26/missing.csv").exists())
            self.assertFalse((Path(td) / "2026/11/26/error.csv").exists())
            self.assertEqual(get.call_args_list[0].args[0], "https://example.invalid/storage/v1/object/private-exports/own/2026/11/26/good.csv")
            self.assertEqual(get.call_args_list[0].kwargs["headers"]["Authorization"], "Bearer test-key")

    def test_default_keeps_public_download_behavior(self):
        with tempfile.TemporaryDirectory() as td:
            argv = ["download", "--date", "2026-11-26", "--exports-dir", td, "--playlist-keys", "good"]
            with patch("sys.argv", argv), patch.dict(os.environ, {
                "SUPABASE_URL": "https://example.invalid", "SUPABASE_SERVICE_ROLE_KEY": "test-key",
            }), patch("scripts.download_exports_from_storage.requests.get", return_value=Mock(status_code=200, content=b"header\n")) as get:
                main()
            self.assertIn("/object/public/", get.call_args.args[0])
            self.assertNotIn("headers", get.call_args.kwargs)

    def test_no_files_reports_zero(self):
        with tempfile.TemporaryDirectory() as td:
            output = Path(td) / "output"
            argv = ["download", "--date", "2026-11-26", "--exports-dir", td,
                    "--playlist-keys", "missing", "--github-output", str(output)]
            with patch("sys.argv", argv), patch.dict(os.environ, {
                "SUPABASE_URL": "https://example.invalid", "SUPABASE_SERVICE_ROLE_KEY": "test-key",
            }), patch("scripts.download_exports_from_storage.requests.get", return_value=Mock(status_code=404)):
                main()
            self.assertEqual(output.read_text(), "restored=0\n")


    def test_strict_restore_distinguishes_missing_objects_from_failed_reads(self):
        for status in (404, 503):
            with self.subTest(status=status), tempfile.TemporaryDirectory() as td:
                output = Path(td) / "output"
                ok = Mock(status_code=200, content=b"isrc,name\nA,Track\n")
                missing_or_error = Mock(status_code=status)
                if status == 503:
                    missing_or_error.raise_for_status.side_effect = requests.HTTPError("unavailable")
                argv = ["download", "--date", "2026-11-26", "--exports-dir", td,
                        "--playlist-keys", "good,other", "--github-output", str(output),
                        "--authenticated", "--strict"]
                with patch("sys.argv", argv), patch.dict(os.environ, {
                    "SUPABASE_URL": "https://example.invalid", "SUPABASE_SERVICE_ROLE_KEY": "test-key",
                }), patch("scripts.download_exports_from_storage.requests.get", side_effect=[ok, missing_or_error]):
                    if status == 404:
                        main()
                        self.assertEqual(output.read_text(), "restored=1\n")
                    else:
                        with self.assertRaisesRegex(SystemExit, "could not verify"):
                            main()
                        self.assertFalse(output.exists())

    def test_required_historical_exports_fail_when_any_playlist_is_missing(self):
        with tempfile.TemporaryDirectory() as td:
            argv = ["download", "--date", "2026-11-26", "--exports-dir", td,
                    "--playlist-keys", "present,missing", "--authenticated", "--require-complete"]
            with patch("sys.argv", argv), patch.dict(os.environ, {
                "SUPABASE_URL": "https://example.invalid", "SUPABASE_SERVICE_ROLE_KEY": "test-key",
            }), patch("scripts.download_exports_from_storage.requests.get", side_effect=[
                Mock(status_code=200, content=b"isrc,name\n"), Mock(status_code=404),
            ]):
                with self.assertRaises(SystemExit):
                    main()

    def test_config_option_restores_the_playlists_of_that_config(self):
        with tempfile.TemporaryDirectory() as td:
            config = Path(td) / "competitors.csv"
            config.write_text("playlist_key,url\nrival,https://example.invalid\n", encoding="utf-8")
            argv = ["download", "--date", "2026-11-26", "--exports-dir", td,
                    "--config", str(config), "--authenticated", "--require-complete"]
            with patch("sys.argv", argv), patch.dict(os.environ, {
                "SUPABASE_URL": "https://example.invalid", "SUPABASE_SERVICE_ROLE_KEY": "test-key",
            }), patch("scripts.download_exports_from_storage.requests.get",
                      return_value=Mock(status_code=200, content=b"isrc,name\n")) as get:
                main()
            self.assertEqual(get.call_count, 1)
            self.assertTrue(get.call_args.args[0].endswith("/rival.csv"))
