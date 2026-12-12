from datetime import date
from unittest.mock import Mock, patch

import pytest

from scripts import supabase_upload_exports as uploads


def response(payload):
    return Mock(json=Mock(return_value=payload), raise_for_status=Mock())


def test_only_days_past_the_window_expire():
    folders = uploads.expired_day_folders("competitor-exports/", date(2026, 12, 13), 30)
    assert folders[0] == "competitor-exports/2026/11/12"
    assert folders[-1] == "competitor-exports/2026/10/30"
    assert len(folders) == uploads.PRUNE_LOOKBACK_DAYS


@pytest.mark.parametrize("prefix,keep", [("", 30), ("/", 30), ("exports", 0)])
def test_pruning_needs_a_prefix_and_a_window(prefix, keep):
    with pytest.raises(ValueError):
        uploads.expired_day_folders(prefix, date(2026, 12, 13), keep)


def test_prune_deletes_old_csvs_only_under_its_own_prefix():
    old = "competitor-exports/2026/11/12"
    listings = {old: [{"name": "a.csv"}, {"name": "keep.txt"}]}
    with patch.object(
        uploads.requests, "post", side_effect=lambda url, **kw: response(listings.get(kw["json"]["prefix"], []))
    ), patch.object(uploads.requests, "delete", return_value=response([])) as delete:
        removed = uploads.prune_old_exports("https://x.test", "k", "b", "competitor-exports", 30, date(2026, 12, 13))
    assert removed == 1
    assert delete.call_count == 1
    assert delete.call_args.kwargs["json"] == {"prefixes": [f"{old}/a.csv"]}
