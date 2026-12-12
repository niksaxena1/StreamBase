import os
import subprocess

import pytest

from scripts import rapidapi_stale_fix as rapid


class FakePg:
    def __init__(self, rows):
        self.rows = None if rows is None else dict(rows)  # (usage_date, provider) -> calls

    def select(self, table, cols, query):
        if self.rows is None:
            raise RuntimeError("usage read unavailable")
        parts = dict(p.split("=", 1) for p in query.split("&"))
        key = (parts["usage_date"][3:], parts["provider"][3:])
        return [{"calls": self.rows[key]}] if key in self.rows else []

    def rpc(self, name, params, idempotent=True):
        assert name == "reserve_stream_lookup_call"
        provider, day, cap = params["p_provider"], params["p_usage_date"], params["p_cap"]
        period = day[:7] if params["p_monthly"] else day
        used = sum(value for (row_day, row_provider), value in self.rows.items()
                   if row_provider == provider and (row_day[:7] if params["p_monthly"] else row_day) == period)
        if used >= cap:
            return None
        key = (day, provider)
        self.rows[key] = self.rows.get(key, 0) + 1
        return self.rows[key]


def test_monthly_provider_row_holds_only_that_days_calls(monkeypatch):
    pg = FakePg({("2026-10-14", "checkleakedcc"): 43})
    usage = {"checkleakedcc": 300}  # month-to-date quota view
    for _ in range(5):
        assert rapid.record_provider_call(pg, "2026-10-15", "checkleakedcc", usage)
    assert pg.rows[("2026-10-15", "checkleakedcc")] == 5
    assert pg.rows[("2026-10-14", "checkleakedcc")] == 43


@pytest.mark.skipif(not os.environ.get("STREAMBASE_TEST_PG_PORT"), reason="Requires a migrated disposable PostgreSQL")
def test_monthly_reservation_counts_later_days_in_same_billing_period():
    sql = """
    BEGIN;
    SET LOCAL ROLE service_role;
    SELECT coalesce(public.reserve_stream_lookup_call('2090-01-02', 'music_analytics', 1, true), -1);
    SELECT coalesce(public.reserve_stream_lookup_call('2090-01-01', 'music_analytics', 1, true), -1);
    SELECT coalesce(public.reserve_stream_lookup_call('2090-02-01', 'music_analytics', 1, true), -1);
    ROLLBACK;
    """
    result = subprocess.run(
        ["psql", "-X", "-qAt", "-h", "127.0.0.1", "-p", os.environ["STREAMBASE_TEST_PG_PORT"],
         "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
        input=sql, text=True, capture_output=True, timeout=15,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == ["1", "-1", "1"]


def test_second_run_same_day_continues_from_stored_count(monkeypatch):
    pg = FakePg({("2026-10-15", "beat_analytics"): 12})
    assert rapid.record_provider_call(pg, "2026-10-15", "beat_analytics", {"beat_analytics": 12})
    assert pg.rows[("2026-10-15", "beat_analytics")] == 13


def test_unverifiable_usage_read_disables_metered_sources(monkeypatch):
    pg = FakePg(None)
    usage = rapid.usage_for_period(pg, "2026-10-15", [])
    assert usage["beat_analytics"] == rapid.BEAT_ANALYTICS_DAILY_CAP
    assert usage["checkleakedcc"] == rapid.CHECKLEAKEDCC_MONTHLY_CAP


def test_quota_reservation_stops_at_provider_cap():
    pg = FakePg({("2026-10-15", "beat_analytics"): rapid.BEAT_ANALYTICS_DAILY_CAP})
    assert not rapid.record_provider_call(pg, "2026-10-15", "beat_analytics", {})
