"""Pure helpers for own-catalog stale-track detection."""


def configured_thresholds(settings_rows):
    """Read the canonical first user-settings row, preserving intentional zeroes."""
    if not settings_rows:
        return 2000, 10
    row = settings_rows[0]
    streams = row.get("stale_track_min_streams")
    average = row.get("stale_track_min_avg_daily")
    return (2000 if streams is None else int(streams), 10 if average is None else int(average))


def isrc_excluded_by_current_membership(isrc, exclusions, playlist_memberships):
    """Global exclusions always apply; scoped exclusions apply only while currently a member."""
    normalized_isrc = str(isrc or "").strip().upper()
    for exclusion in exclusions:
        excluded_isrc = str(exclusion.get("isrc") or "").strip().upper()
        playlist_key = str(exclusion.get("playlist_key") or "").strip()
        if excluded_isrc != normalized_isrc:
            continue
        if not playlist_key or normalized_isrc in playlist_memberships.get(playlist_key, set()):
            return True
    return False
