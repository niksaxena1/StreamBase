from stale_track_detection import configured_thresholds, isrc_excluded_by_current_membership


def test_zero_stale_thresholds_are_preserved():
    assert configured_thresholds([{"stale_track_min_streams": 0, "stale_track_min_avg_daily": 0}]) == (0, 0)


def test_missing_stale_thresholds_use_defaults():
    assert configured_thresholds([{"stale_track_min_streams": None}]) == (2000, 10)
    assert configured_thresholds([]) == (2000, 10)


def test_playlist_exclusion_only_suppresses_tracks_currently_in_that_playlist():
    exclusions = [{"playlist_key": "playlist-a", "isrc": "TRACK1"}]
    memberships = {"playlist-a": {"OTHER"}, "playlist-b": {"TRACK1"}}
    assert not isrc_excluded_by_current_membership("track1", exclusions, memberships)


def test_playlist_exclusion_suppresses_current_member_and_global_exclusion_still_applies():
    scoped = [{"playlist_key": "playlist-a", "isrc": "TRACK1"}]
    global_ = [{"playlist_key": None, "isrc": "TRACK1"}]
    memberships = {"playlist-a": {"TRACK1"}}
    assert isrc_excluded_by_current_membership("track1", scoped, memberships)
    assert isrc_excluded_by_current_membership("track1", global_, {})
