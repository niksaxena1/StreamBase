from unittest.mock import Mock

import pytest

from scripts.sot_refresh_playlists import try_click_refresh_now


@pytest.mark.parametrize("dry_run,enabled,expected", [
    (True, True, "would_click"),
    (True, False, "disabled"),
    (False, True, "clicked"),
])
def test_refresh_preview_checks_controls_without_clicking(monkeypatch, dry_run, enabled, expected):
    monkeypatch.setattr("scripts.sot_refresh_playlists.fast_pause", Mock())
    page = Mock()
    button = page.get_by_role.return_value
    button.count.return_value = 1
    button.first.is_enabled.return_value = enabled

    assert try_click_refresh_now(page, dry_run=dry_run) == expected
    assert button.first.click.call_count == (1 if expected == "clicked" else 0)
