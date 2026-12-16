import unittest
from unittest.mock import Mock, patch

from scripts.evaluate_playlist_watch_alerts import AlertRule, Postgrest, Snapshot, evaluate_alerts, evaluate_rule_for_playlist


class PlaylistWatchAlertEvaluatorTests(unittest.TestCase):
    def test_alerts_when_today_exceeds_seven_day_average_by_absolute_and_percent_thresholds(self):
        rule = AlertRule(
            id=7,
            user_id="user-1",
            recipient_email="listener@example.com",
            rule_name="Spike watch",
            min_absolute_jump=300,
            min_percent_jump=20,
            comparison_window_days=7,
        )
        snapshots = [
            Snapshot("2026-05-19", 1000),
            Snapshot("2026-05-20", 1020),
            Snapshot("2026-05-21", 980),
            Snapshot("2026-05-22", 1010),
            Snapshot("2026-05-23", 995),
            Snapshot("2026-05-24", 1005),
            Snapshot("2026-05-25", 990),
            Snapshot("2026-05-26", 1400),
        ]

        event = evaluate_rule_for_playlist(
            rule,
            playlist={"spotify_playlist_id": "playlist-1", "display_name": "Big List"},
            snapshots=snapshots,
            run_date="2026-05-26",
        )

        self.assertIsNotNone(event)
        self.assertEqual(event["absolute_jump"], 400)
        self.assertAlmostEqual(event["percent_jump"], 40.0)
        self.assertEqual(event["baseline_count"], 1000)

    def test_requires_all_configured_thresholds_to_match(self):
        rule = AlertRule(
            id=8,
            user_id="user-1",
            recipient_email="listener@example.com",
            rule_name="Big absolute only",
            min_absolute_jump=500,
            min_percent_jump=20,
            comparison_window_days=7,
        )
        snapshots = [
            Snapshot("2026-05-19", 1000),
            Snapshot("2026-05-20", 1000),
            Snapshot("2026-05-21", 1000),
            Snapshot("2026-05-22", 1000),
            Snapshot("2026-05-23", 1000),
            Snapshot("2026-05-24", 1000),
            Snapshot("2026-05-25", 1000),
            Snapshot("2026-05-26", 1300),
        ]

        event = evaluate_rule_for_playlist(rule, {"spotify_playlist_id": "playlist-1"}, snapshots, "2026-05-26")

        self.assertIsNone(event)

    def test_does_not_alert_without_enough_baseline_history(self):
        rule = AlertRule(
            id=9,
            user_id="user-1",
            recipient_email="listener@example.com",
            rule_name="Needs history",
            min_absolute_jump=100,
            min_percent_jump=None,
            comparison_window_days=7,
        )
        snapshots = [Snapshot("2026-05-25", 1000), Snapshot("2026-05-26", 1200)]

        event = evaluate_rule_for_playlist(rule, {"spotify_playlist_id": "playlist-1"}, snapshots, "2026-05-26")

        self.assertIsNone(event)

    def test_rounds_a_half_baseline_up_like_the_browser_preview(self):
        # Same fixture as alertPreview.test.ts: the average is 100.5.
        rule = AlertRule(
            id=10,
            user_id="user-1",
            recipient_email="listener@example.com",
            rule_name="Boundary",
            min_absolute_jump=100,
            min_percent_jump=None,
            comparison_window_days=14,
        )
        snapshots = [Snapshot(f"2026-05-{day:02d}", 100 if day <= 7 else 101) for day in range(1, 15)]
        playlist = {"spotify_playlist_id": "playlist-1"}

        below = evaluate_rule_for_playlist(rule, playlist, [*snapshots, Snapshot("2026-05-15", 200)], "2026-05-15")
        at_limit = evaluate_rule_for_playlist(rule, playlist, [*snapshots, Snapshot("2026-05-15", 201)], "2026-05-15")

        self.assertIsNone(below)
        self.assertEqual(at_limit["baseline_count"], 101)

    def test_does_not_alert_across_a_missed_calendar_snapshot(self):
        rule = AlertRule(10, "user-1", "listener@example.com", "Yesterday", 100, None, 1)
        event = evaluate_rule_for_playlist(
            rule,
            {"spotify_playlist_id": "playlist-1"},
            [Snapshot("2026-11-01", 100), Snapshot("2026-11-03", 300)],
            "2026-11-03",
        )
        self.assertIsNone(event)

    def test_committed_sent_alert_is_not_marked_failed_or_delivered_again(self):
        rule = AlertRule(12, "user-1", "listener@example.com", "Spike", 100, None, 1)

        class FakePostgrest:
            status = None

            def select_active_rules(self):
                return [rule]

            def select_rule_playlist_ids(self, _rule_id):
                return []

            def select_active_playlists(self, _playlist_ids):
                return [{"spotify_playlist_id": "playlist-1", "display_name": "List"}]

            def event_exists(self, _rule_id, _playlist_id, _run_date):
                return self.status is not None

            def select_snapshots(self, _playlist_id, _limit):
                return [Snapshot("2026-11-01", 100), Snapshot("2026-11-02", 300)]

            def reserve_event(self, _event):
                if self.status is not None:
                    return False
                self.status = "sending"
                return True

            def finish_event(self, _event, status, _error_message=None):
                self.status = status
                if status == "sent":
                    raise TimeoutError("reply lost after commit")

        pg = FakePostgrest()
        with patch("scripts.evaluate_playlist_watch_alerts.send_email") as send:
            first = evaluate_alerts(pg, "2026-11-02")
            second = evaluate_alerts(pg, "2026-11-02")

        self.assertEqual(first["sent"], 1)
        self.assertEqual(pg.status, "sent")
        self.assertEqual(second["skipped_duplicates"], 1)
        send.assert_called_once()

    def test_alert_that_could_not_be_sent_is_tried_again_on_the_next_run(self):
        rule = AlertRule(12, "user-1", "listener@example.com", "Spike", 100, None, 1)
        pg = Postgrest("https://example.supabase.co", "secret")
        row = {"status": None}

        def response(code, rows):
            return Mock(status_code=code, content=b"x", text="", json=Mock(return_value=rows))

        def post(_url, json, **_kwargs):
            if row["status"] is not None:
                return response(200, [])
            row.update(json)
            return response(201, [dict(row)])

        def patch_row(url, json, **_kwargs):
            if f"status=eq.{row['status']}" not in url:
                return response(200, [])
            row.update(json)
            return response(200, [dict(row)])

        def request(_method, path):
            self.assertIn("status=neq.failed", path)
            return response(200, [row] if row["status"] not in (None, "failed") else [])

        module = "scripts.evaluate_playlist_watch_alerts"
        with patch.object(pg, "select_active_rules", return_value=[rule]), \
                patch.object(pg, "select_rule_playlist_ids", return_value=[]), \
                patch.object(pg, "select_active_playlists",
                             return_value=[{"spotify_playlist_id": "playlist-1", "display_name": "List"}]), \
                patch.object(pg, "select_snapshots",
                             return_value=[Snapshot("2026-11-01", 100), Snapshot("2026-11-02", 300)]), \
                patch.object(pg, "_request", side_effect=request), \
                patch(f"{module}.requests.post", side_effect=post), \
                patch(f"{module}.requests.patch", side_effect=patch_row), \
                patch(f"{module}.send_email", side_effect=[OSError("mail server down"), None]) as send:
            first = evaluate_alerts(pg, "2026-11-02")
            self.assertEqual((first["failed"], row["status"]), (1, "failed"))
            second = evaluate_alerts(pg, "2026-11-02")
            self.assertEqual((second["sent"], row["status"], row["error_message"]), (1, "sent", None))
            third = evaluate_alerts(pg, "2026-11-02")
        self.assertEqual(third["skipped_duplicates"], 1)
        self.assertEqual(send.call_count, 2)

    def test_rule_and_scope_reads_continue_after_the_rest_row_cap(self):
        pg = Postgrest("https://example.supabase.co", "secret")
        rule_rows = [
            {"id": index + 1, "user_id": "u", "recipient_email": "a@example.com", "rule_name": "r",
             "min_absolute_jump": 1, "min_percent_jump": None, "comparison_window_days": 1}
            for index in range(1001)
        ]
        calls = []

        def request(_method, path):
            calls.append(path)
            response = Mock()
            response.json.return_value = rule_rows[:1000] if "id=gt." not in path else rule_rows[1000:] if "id=gt.1000" in path else []
            return response

        with patch.object(pg, "_request", side_effect=request):
            self.assertEqual(len(pg.select_active_rules()), 1001)
        self.assertTrue(any("id=gt.1000" in path for path in calls))

        scope_rows = [{"spotify_playlist_id": f"{index:04d}"} for index in range(1001)]
        calls.clear()

        def scope_request(_method, path):
            calls.append(path)
            response = Mock()
            response.json.return_value = scope_rows[:1000] if "spotify_playlist_id=gt." not in path else scope_rows[1000:] if "spotify_playlist_id=gt.0999" in path else []
            return response

        with patch.object(pg, "_request", side_effect=scope_request):
            self.assertEqual(len(pg.select_rule_playlist_ids(1)), 1001)
        self.assertTrue(any("spotify_playlist_id=gt.0999" in path for path in calls))

        calls.clear()
        playlist_rows = [{"spotify_playlist_id": f"{index:04d}"} for index in range(1001)]

        def playlist_request(_method, path):
            calls.append(path)
            response = Mock()
            response.json.return_value = playlist_rows[:1000] if "spotify_playlist_id=gt." not in path else playlist_rows[1000:] if "spotify_playlist_id=gt.0999" in path else []
            return response

        with patch.object(pg, "_request", side_effect=playlist_request):
            self.assertEqual(len(pg.select_active_playlists()), 1001)
        self.assertTrue(any("spotify_playlist_id=gt.0999" in path for path in calls))


if __name__ == "__main__":
    unittest.main()
