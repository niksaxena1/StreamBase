import unittest
from unittest.mock import Mock, patch

import scripts.collect_playlist_watch_track_streams as c

from scripts.collect_playlist_watch_track_streams import (
    normalize_items,
    load_existing_memberships,
    overall_check_failed,
    parse_playcount,
    playlist_check_status,
    plan_memberships,
    tracks_to_collect,
)
from scripts.streambase_postgrest import Postgrest

A, B, C, D = "A" * 22, "B" * 22, "C" * 22, "D" * 22


def item(tid, added="2026-11-01T10:00:00Z", **extra):
    track = {"type": "track", "id": tid, "name": f"n{tid[0]}", "external_ids": {"isrc": "X"},
             "artists": [{"name": "One"}, {"name": "Two"}],
             "album": {"name": "Alb", "release_date": "2026-10-01",
                       "images": [{"url": "big", "width": 640}, {"url": "small", "width": 64}, {"url": "tiny", "width": 32}]}}
    track.update(extra)
    return {"added_at": added, "is_local": False, "track": track}


class TrackStreamsCollectorTests(unittest.TestCase):
    def test_aborted_play_count_batch_fails_even_when_unattempted_tracks_would_hide_ratio(self):
        self.assertEqual(playlist_check_status(3, 3, True), "failed")
        self.assertTrue(overall_check_failed(1, 3, 100))

    def test_small_failure_rate_and_empty_playlist_remain_valid(self):
        self.assertEqual(playlist_check_status(1, 100, False), "partial")
        self.assertEqual(playlist_check_status(0, 0, False), "ok")
        self.assertFalse(overall_check_failed(0, 1, 100))

    def test_normalize_skips_local_episodes_null_and_duplicates(self):
        items = [
            item(A),
            {"is_local": True, "track": {"type": "track", "id": B}},
            item(C, type="episode"),
            {"track": None},
            item(A),
            item(D),
        ]
        rows = normalize_items(items)
        self.assertEqual([r["spotify_track_id"] for r in rows], [A, D])
        self.assertEqual([r["position"] for r in rows], [0, 1])
        self.assertEqual(rows[0]["artists"], "One, Two")
        self.assertEqual(rows[0]["image_url"], "small")

    def test_plan_memberships_new_kept_readded_removed(self):
        current = normalize_items([item(A), item(B), item(D)])
        existing = [
            {"spotify_track_id": A, "first_seen_date": "2026-10-01", "removed_date": None},
            {"spotify_track_id": C, "first_seen_date": "2026-10-01", "removed_date": None},
            {"spotify_track_id": D, "first_seen_date": "2026-09-01", "removed_date": "2026-10-20"},
        ]
        upserts, removed = plan_memberships("P" * 22, current, existing, "2026-11-06")
        by = {u["spotify_track_id"]: u for u in upserts}
        self.assertEqual(by[A]["first_seen_date"], "2026-10-01")
        self.assertEqual(by[B]["first_seen_date"], "2026-11-06")
        self.assertEqual(by[D]["first_seen_date"], "2026-09-01")  # re-added keeps history
        self.assertIsNone(by[D]["removed_date"])
        self.assertTrue(all(u["last_seen_date"] == "2026-11-06" for u in upserts))
        self.assertEqual(removed, [C])

    def test_membership_read_pages_before_preserving_first_seen_and_removals(self):
        older = [{"spotify_track_id": f"A{i:021d}", "first_seen_date": "2026-10-01", "removed_date": "2026-10-30"}
                 for i in range(1000)]
        older.append({"spotify_track_id": D, "first_seen_date": "2026-10-01", "removed_date": None})
        older.append({"spotify_track_id": "Z" * 22, "first_seen_date": "2026-10-01", "removed_date": None})
        response_a = Mock(status_code=200, text="")
        response_a.json.return_value = older[:1000]
        response_b = Mock(status_code=200, text="")
        response_b.json.return_value = older[1000:]
        pg = Postgrest("https://example.supabase.co", "secret", schema="playlist_watch", max_retries=0)

        with patch("scripts.streambase_postgrest.requests.request", side_effect=[response_a, response_b]) as request:
            existing = load_existing_memberships(pg, "playlist")

        upserts, removed = plan_memberships("playlist", normalize_items([item(D)]), existing, "2026-11-01")
        self.assertEqual(upserts[0]["first_seen_date"], "2026-10-01")
        self.assertEqual(removed, ["Z" * 22])
        self.assertEqual(request.call_count, 2)

    def test_tracks_to_collect_includes_removed_inside_retention(self):
        current = normalize_items([item(A)])
        existing = [
            {"spotify_track_id": A, "removed_date": None},
            {"spotify_track_id": B, "removed_date": "2026-10-10"},  # 27 days ago -> keep
            {"spotify_track_id": C, "removed_date": "2026-09-01"},  # too old -> drop
            {"spotify_track_id": D, "removed_date": None},          # removed today
        ]
        ids = tracks_to_collect(current, existing, [D], "2026-11-06", 30)
        self.assertEqual(ids, [A, B, D])

    def test_parse_playcount(self):
        self.assertEqual(parse_playcount({"data": {"trackUnion": {"playcount": "39390"}}}), 39390)
        self.assertIsNone(parse_playcount({"data": {"trackUnion": {"playcount": None}}}))
        self.assertIsNone(parse_playcount({"data": {"trackUnion": None}}))
        with self.assertRaises(RuntimeError):
            parse_playcount({"errors": [{"message": "PersistedQueryNotFound"}]})


if __name__ == "__main__":
    unittest.main()


def test_norm_title_strips_mix_and_feat():
    assert c.norm_title("DANGER DANGER (feat. Skepta)") == "danger danger"
    assert c.norm_title("Circles Thru My Mind - Original Mix") == "circles thru my mind"
    assert c.norm_title("3:30AM (ft. Lzee) ") == "3 30am"


def _cand(tid, name, artists, isrc):
    return {"id": tid, "name": name, "artists": [{"name": a} for a in artists], "external_ids": {"isrc": isrc}}


def test_pick_name_match_original_skips_remix_and_prefers_registrant():
    cands = [
        _cand("r1", "Takes Me - Someone Remix", ["Sapian"], "USA2P2676600"),
        _cand("x1", "Takes Me", ["Sapian"], "GBXXX2600001"),
        _cand("o1", "Takes Me", ["Sapian"], "USA2P2676605"),
        _cand("w1", "Takes Me", ["Other Artist"], "USA2P2676606"),
    ]
    assert c.pick_name_match(cands, "Takes Me", "Extended Mix", "Sapian", "USA2P2678733")["id"] == "o1"


def test_pick_name_match_remix_requires_remix_name():
    cands = [
        _cand("o1", "The Sign", ["Ace of Base"], "SEAAA0000001"),
        _cand("t1", "The Sign - Tiesto Remix", ["Ace of Base", "Tiesto"], "SEAAA0000002"),
    ]
    assert c.pick_name_match(cands, "The Sign", "Tiesto Remix", "Ace of Base", "SEAAA0000009")["id"] == "t1"
    assert c.pick_name_match(cands[:1], "The Sign", "Tiesto Remix", "Ace of Base", "X") is None
