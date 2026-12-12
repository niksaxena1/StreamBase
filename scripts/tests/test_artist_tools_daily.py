from contextlib import nullcontext
from datetime import datetime, timezone
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import artist_tools_daily as daily
from artist_tools_mcp import ArtistToolsError, DailyLimit, LeaseBusy

D = "2026-10-10"


def track(isrc, streams=100):
    return {"isrc": isrc, "spotify_track_id": "spotify-" + isrc,
            "name": "Track " + isrc, "latest": [{"streams_cumulative": streams}]}


def warning(*isrcs):
    return {"run_date": D, "details_json": {"affected_tracks": [
        {"isrc": isrc, "streams_cumulative": 100} for isrc in isrcs]}}


def test_priority_today_then_90_day_frequency_then_latest_streams():
    tracks = [track("high", 9999), track("today", 1), track("frequent", 2),
              track("occasional", 999), track("low", 3), track("saved", 10000)]
    warnings = [warning("frequent", "occasional"), warning("frequent")]
    result = daily.priority_tracks(tracks, warning("today")["details_json"]["affected_tracks"], warnings, {"spotify-saved"})
    assert [row["isrc"] for row in result] == ["today", "frequent", "occasional", "high", "low"]


@pytest.mark.parametrize("observed,previous,existing,expected", [
    (101, 100, set(), True), (101, 101, set(), True),
    (100, 99, set(), False), (99, 98, set(), False),
    (101, 102, set(), False), (101, None, set(), False),
    (None, 100, set(), False), (101, 100, {"A"}, False),
])
def test_override_sanity_no_decrease_or_overwrite(observed, previous, existing, expected):
    rows = daily.override_rows(D, [{"isrc": " a ", "streams_cumulative": 100}],
                               {"A": observed}, {"A": previous}, existing)
    assert bool(rows) is expected
    if rows:
        assert rows == [{"date": D, "isrc": "A", "streams_cumulative_override": 101,
                         "note": "stale-fix: artist.tools auto"}]


@pytest.mark.parametrize("count,expected", [(499, 499), (500, 0), (501, 0)])
def test_threshold_applies_to_whole_stale_warning(count, expected):
    stale = [{"isrc": str(i), "streams_cumulative": 100} for i in range(count)]
    observed = {str(i): 101 for i in range(count)}
    previous = {str(i): 100 for i in range(count)}
    assert len(daily.override_rows(D, stale, observed, previous, set())) == expected


class PG:
    base, h = "https://db.invalid/rest/v1", {"apikey": "test"}

    def __init__(self):
        self.tables = {"tracks": [track("A"), track("B"), track("C")],
                       "ingestion_warnings": [warning("A", "B", "C")],
                       "artist_tools_saved_tracks": [], "artist_tools_track_streams": [],
                       "artist_tools_runs": [],
                       "user_settings": [],
                       "track_daily_streams_effective_public": [{"isrc": i, "streams_cumulative": 100} for i in ("A", "B", "C")],
                       "track_daily_stream_overrides": [{"date": D, "isrc": "A", "streams_cumulative_override": 110,
                                                         "note": "stale-fix: Beat Analytics auto"}]}
        self.writes, self.rpcs, self.reads = [], [], []
        self.concurrent_override = None

    def select(self, table, columns, filters):
        self.reads.append((table, columns, filters))
        rows = self.tables[table]
        if table == "artist_tools_runs":
            return [row for row in rows if row.get("run_date") == D
                    and ("status=eq.success" not in filters or row["status"] == "success")
                    and all(row.get("started_at") and
                            (datetime.fromisoformat(row["started_at"]) >= datetime.fromisoformat(part[15:])
                             if part.startswith("started_at=gte.") else
                             datetime.fromisoformat(row["started_at"]) < datetime.fromisoformat(part[14:]))
                            for part in filters.split("&") if part.startswith(("started_at=gte.", "started_at=lt.")))]
        if table == "artist_tools_track_streams":
            return [row for row in rows if f"date=eq.{row['date']}" in filters]
        return rows

    def select_all(self, table, columns, filters, **kwargs):
        return self.select(table, columns, filters)

    def upsert(self, table, rows, on_conflict):
        self.writes.append((table, rows, on_conflict))
        keys = on_conflict.split(",")
        for row in rows:
            match = next((old for old in self.tables[table] if all(old.get(key) == row.get(key) for key in keys)), None)
            if match is not None:
                match.update(row)
            else:
                self.tables[table].append(dict(row))

    def _request(self, method, url, headers, data, **kwargs):
        assert method == "POST" and url.endswith("?on_conflict=date,isrc")
        assert headers["Prefer"] == "resolution=ignore-duplicates,return=representation"
        rows = json.loads(data)
        if self.concurrent_override:
            self.tables["track_daily_stream_overrides"].append(self.concurrent_override)
        existing = {row["isrc"] for row in self.tables["track_daily_stream_overrides"]}
        inserted = [row for row in rows if row["isrc"] not in existing]
        self.tables["track_daily_stream_overrides"].extend(inserted)
        return SimpleNamespace(status_code=201, json=lambda: inserted)

    def rpc(self, name, params):
        self.rpcs.append((name, params))


class Tokens:
    def access_token(self):
        return "test-access"

    def heartbeat(self):
        pass


class Client:
    rate_limited = False
    daily_limited = False

    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def call_tool(self, name, args):
        self.calls.append((name, args))
        result = self.responses.pop(0)
        if isinstance(result, Exception):
            if isinstance(result, DailyLimit):
                self.rate_limited = self.daily_limited = True
            raise result
        return result


def folder(*pairs):
    return {"result": {"totalCount": len(pairs), "items": [{"spotifyId": "spotify-" + i, "streams": n} for i, n in pairs]}}


@pytest.fixture(autouse=True)
def summary_path(tmp_path, monkeypatch):
    monkeypatch.setattr(daily, "SUMMARY_PATH", tmp_path / "summary.json")
    monkeypatch.setattr(daily, "utcnow", lambda: datetime(2026, 10, 10, 16, tzinfo=timezone.utc))
    # Keep the existing cascade assertions focused on repair behavior. The real
    # best-effort snapshot hook is exercised in test_home_snapshots_after_overrides.
    monkeypatch.setattr(daily, "refresh_own_home_snapshots", lambda *_: None)


def run(pg, client, **kwargs):
    return daily.run(pg, D, token_factory=lambda _: nullcontext(Tokens()), client_factory=lambda _: client, **kwargs)


def test_end_to_end_reconciles_adds_observes_without_overwriting_rapidapi():
    pg = PG()
    client = Client([folder(("A", 115)), {"result": {"added": True}}, {"result": {"added": True}},
                     folder(("A", 115), ("B", 120), ("C", 125))])
    assert run(pg, client) == 0
    assert [name for name, _ in client.calls] == ["list_dashboard_entities", "add_entity_to_folder",
                                                 "add_entity_to_folder", "list_dashboard_entities"]
    assert len(pg.tables["artist_tools_saved_tracks"]) == 3
    assert len(pg.tables["artist_tools_track_streams"]) == 3
    overrides = pg.tables["track_daily_stream_overrides"]
    assert overrides[0]["streams_cumulative_override"] == 110
    assert overrides[0]["note"] == "stale-fix: Beat Analytics auto"
    assert len(overrides) == 3
    assert pg.rpcs == [("spotibase_recompute_playlist_daily_stats_cascade", {"p_start_date": D})]
    summary = json.loads(daily.SUMMARY_PATH.read_text())
    assert (summary["added"], summary["observed"], summary["fixed"], summary["remaining_unsaved"]) == (2, 3, 2, 0)
    assert pg.tables["artist_tools_runs"][0]["status"] == "success"
    assert pg.writes[0][1][0]["status"] == "running"
    assert all("competitor" not in table for table, _, _ in pg.reads)
    history_filter = next(filters for table, _, filters in pg.reads if table == "ingestion_warnings" and "gte" in filters)
    assert "run_date=gte.2026-07-13" in history_filter


def test_daily_add_quota_is_clean_stop_and_observation_continues():
    pg = PG()
    pg.tables["artist_tools_saved_tracks"] = [{"spotify_track_id": "spotify-A"}]
    client = Client([DailyLimit("artist.tools daily quota reached."), folder(("A", 110), ("B", 120))])
    assert run(pg, client) == 0
    summary = json.loads(daily.SUMMARY_PATH.read_text())
    assert summary["add_daily_limited"] and summary["rate_limited"] and summary["daily_limited"]
    assert summary["added"] == 0 and summary["observed"] == 2 and summary["remaining_unsaved"] == 2
    assert summary["error"] is None


def test_skip_if_done_never_creates_client_or_touches_credentials():
    pg = PG()
    pg.tables["artist_tools_runs"] = [{"status": "success", "run_date": D, "started_at": D + "T15:00:00+00:00"}]

    def forbidden(*args):
        pytest.fail("Skip must not touch OAuth/MCP")

    assert daily.run(pg, D, skip_if_done=True, token_factory=forbidden, client_factory=forbidden) == 0
    assert not pg.writes
    assert json.loads(daily.SUMMARY_PATH.read_text())["skipped"]


def test_skip_rechecked_inside_lease():
    pg = PG()

    def acquired(_):
        pg.tables["artist_tools_runs"] = [{"status": "success", "run_date": D, "started_at": D + "T15:00:00+00:00"}]
        return nullcontext(Tokens())

    assert daily.run(pg, D, skip_if_done=True, token_factory=acquired) == 0
    assert not pg.writes


def test_invalid_grant_marks_run_failed_and_summary_clear():
    pg = PG()

    class BrokenTokens:
        def access_token(self):
            raise ArtistToolsError("artist.tools invalid_grant: re-run authorize")

        def heartbeat(self):
            pass

    assert daily.run(pg, D, token_factory=lambda _: nullcontext(BrokenTokens()), client_factory=lambda _: Client([])) == 1
    assert pg.tables["artist_tools_runs"][0]["status"] == "failed"
    assert "re-run authorize" in json.loads(daily.SUMMARY_PATH.read_text())["error"]


def test_lease_contention_does_not_modify_run_row():
    pg = PG()
    pg.tables["artist_tools_runs"] = [{"status": "running", "run_date": D}]

    def busy(_):
        raise LeaseBusy("Another runner holds the artist.tools lease")

    assert daily.run(pg, D, token_factory=busy) == 1
    assert not pg.writes
    assert pg.tables["artist_tools_runs"][0]["status"] == "running"


def test_override_insert_does_not_overwrite_concurrent_rapidapi_fix():
    pg = PG()
    pg.concurrent_override = {"date": D, "isrc": "B", "note": "stale-fix: Music Metrics auto", "streams_cumulative_override": 150}
    assert daily.write_overrides(pg, [{"date": D, "isrc": "B", "note": "stale-fix: artist.tools auto",
                                      "streams_cumulative_override": 120}]) == []
    assert pg.tables["track_daily_stream_overrides"][-1]["streams_cumulative_override"] == 150


def test_cascade_recovery_after_previous_failed_run():
    pg = PG()
    pg.tables["track_daily_stream_overrides"].append({"date": D, "isrc": "B", "note": "stale-fix: artist.tools auto"})
    assert run(pg, Client([folder(("A", 110), ("B", 120))]), max_adds=0) == 0
    assert len(pg.rpcs) == 1


def test_folder_pagination_and_limit():
    first = {"result": {"totalCount": 101, "items": [{"spotifyId": "other"}] * 100}}
    second = {"result": {"totalCount": 101, "items": [{"spotifyId": "last"}]}}
    client = Client([first, second])
    assert len(list(daily.folder_pages(client))) == 2
    assert [args["page"] for _, args in client.calls] == [1, 2]
    assert all(args["limit"] == 100 for _, args in client.calls)
    too_many = {"result": {"totalCount": 10001, "items": [{"spotifyId": "other"}] * 100}}
    with pytest.raises(ArtistToolsError, match="100-page"):
        list(daily.folder_pages(Client([too_many] * 100)))


def test_observation_daily_limit_preserves_partial_rows():
    pg = PG()
    first = {"result": {"totalCount": 101, "items": [{"spotifyId": "spotify-B", "streams": 120}]}}
    assert run(pg, Client([first, DailyLimit("artist.tools daily quota reached.")]), max_adds=0) == 0
    summary = json.loads(daily.SUMMARY_PATH.read_text())
    assert summary["observation_incomplete"] and summary["observe_daily_limited"]
    assert summary["fixed"] == 1 and summary["observed"] == 1


def test_max_adds_and_unrelated_folder_items():
    pg = PG()
    client = Client([folder(("unrelated", 999)), {"result": {"added": True}}, folder(("A", 120), ("unrelated", 999))])
    assert run(pg, client, max_adds=1) == 0
    assert len(pg.tables["artist_tools_track_streams"]) == 1
    assert len(pg.tables["artist_tools_saved_tracks"]) == 2
    assert {name for name, _ in client.calls} == {"add_entity_to_folder", "list_dashboard_entities"}
    assert json.loads(daily.SUMMARY_PATH.read_text())["remaining_unsaved"] == 2


def test_hard_error_never_logs_raw_secret(capsys):
    pg = PG()
    assert run(pg, Client([RuntimeError("secret-token")]), max_adds=0) == 1
    assert "secret-token" not in capsys.readouterr().out
    assert "secret-token" not in daily.SUMMARY_PATH.read_text()


@pytest.mark.parametrize("value", [False, -1, 12.5, "garbage"])
def test_invalid_counts_fail(value):
    assert run(PG(), Client([folder(("B", value))]), max_adds=0) == 1


def test_one_invalid_count_is_skipped_and_the_repair_still_runs(capsys):
    pg = PG()
    assert run(pg, Client([folder(("A", 110.5), ("B", 120), ("C", 130.0))]), max_adds=0) == 0
    summary = json.loads(daily.SUMMARY_PATH.read_text())
    assert summary["status"] == "success" and summary["invalid_counts"] == 1
    assert {row["isrc"]: row["streams"] for row in pg.tables["artist_tools_track_streams"]} == {"B": 120, "C": 130}
    assert summary["fixed"] >= 1
    assert "event=invalid_count spotify_id=spotify-A type=float value='110.5'" in capsys.readouterr().out


def test_mostly_invalid_counts_fail():
    assert run(PG(), Client([folder(("A", 1.5), ("B", 2.5), ("C", 130))]), max_adds=0) == 1


def test_historical_cli_date_is_rejected_before_database(monkeypatch):
    monkeypatch.setattr(daily, "database_from_env", lambda: pytest.fail("Historical invocation must not touch DB"))
    with pytest.raises(SystemExit) as error:
        daily.main(["run", "--date", "2000-01-01"])
    assert error.value.code == 2


def test_disabled_auto_fix_still_observes_but_never_writes_overrides():
    pg = PG()
    pg.tables["user_settings"] = [{"rapidapi_auto_fix_enabled": False}]
    assert run(pg, Client([folder(("A", 110), ("B", 120))]), max_adds=0) == 0
    assert len(pg.tables["artist_tools_track_streams"]) == 2
    assert len(pg.tables["track_daily_stream_overrides"]) == 1
    assert not pg.rpcs
    assert json.loads(daily.SUMMARY_PATH.read_text())["auto_fix_disabled"]


def test_midnight_rollover_never_mislabels_observation(monkeypatch):
    pg = PG()
    monkeypatch.setattr(daily, "utcnow", lambda: datetime(2026, 10, 11, 0, tzinfo=timezone.utc))
    assert run(pg, Client([folder(("B", 120))]), max_adds=0) == 1
    assert not pg.tables["artist_tools_track_streams"]
    assert "UTC date changed" in json.loads(daily.SUMMARY_PATH.read_text())["error"]


@pytest.mark.parametrize("source", ["header", "payload"])
def test_long_retry_stops_adds_without_sleep_and_still_observes(source, capsys):
    import artist_tools_mcp as mcp
    from test_artist_tools_mcp import Response, StubTokens

    pg = PG()
    pg.tables["artist_tools_saved_tracks"] = [{"spotify_track_id": "spotify-A"}]
    limited = (Response({"secret": "private-body"}, 429, {"Retry-After": "5400"})
               if source == "header" else Response({"error": {"code": "rate_limit_exceeded",
                   "retryable": True, "retryAfterSeconds": 5400, "message": "private-body"}}))
    replies = [Response({"result": {"added": True}}), limited,
               Response({"result": folder(("A", 110), ("B", 120))})]
    tokens = StubTokens()
    tokens.heartbeat = lambda: None
    tokens.access_token = lambda **_: "private-access-token"
    client = mcp.MCPClient(tokens, SimpleNamespace(post=lambda *a, **k: replies.pop(0)),
                           monotonic=lambda: tokens.clock)
    client.initialized = True
    assert daily.run(pg, D, token_factory=lambda _: nullcontext(tokens), client_factory=lambda _: client) == 0
    summary = json.loads(daily.SUMMARY_PATH.read_text())
    assert summary["add_rate_limited"] and summary["retry_after_seconds"] == 5400
    assert summary["added"] == 1 and summary["observed"] == 2 and summary["fixed"] == 1
    assert summary["rate_limited"] and not summary["daily_limited"]
    assert max(tokens.waits) < 13
    assert limited.closed and not replies
    log = next(line for line in capsys.readouterr().out.splitlines() if "rate_limit" in line and "attempt=" in line)
    assert "tool=add_entity_to_folder" in log and "attempt=1" in log
    assert "wait_seconds=5400" in log and f"http_status={limited.status_code}" in log
    assert "private-body" not in log and "private-access-token" not in log
    assert "Authorization" not in log


def test_long_observation_wait_repairs_partial_pages():
    import artist_tools_mcp as mcp

    pg = PG()
    first = {"result": {"totalCount": 101, "items": [{"spotifyId": "spotify-B", "streams": 120}]}}
    client = Client([first, mcp.LongRateLimit("list_dashboard_entities", 3600)])
    assert run(pg, client, max_adds=0) == 0
    summary = json.loads(daily.SUMMARY_PATH.read_text())
    assert summary["observation_incomplete"] and summary["observe_rate_limited"]
    assert summary["retry_after_seconds"] == 3600
    assert summary["fixed"] == 1 and len(pg.rpcs) == 1


@pytest.mark.parametrize("phase", ["adds", "observation", "observation_complete", "repair"])
def test_run_budget_finalizes_row(phase, monkeypatch, capsys):
    clock = [0.0]
    monkeypatch.setattr(daily.time, "monotonic", lambda: clock[0])
    pg = PG()
    pg.tables["artist_tools_saved_tracks"] = [{"spotify_track_id": "spotify-A"}]

    original_upsert = pg.upsert

    def slow_upsert(table, *args, **kwargs):
        result = original_upsert(table, *args, **kwargs)
        # Model a completed persistence request crossing the deadline, so the
        # next unit of work must stop while retaining the committed rows.
        if (phase == "adds" and table == "artist_tools_saved_tracks"
                or phase.startswith("observation") and table == "artist_tools_track_streams"):
            clock[0] = daily.RUN_BUDGET_SECONDS + 1
        return result

    original_select = pg.select

    def slow_select(table, *args, **kwargs):
        result = original_select(table, *args, **kwargs)
        if phase == "repair" and table == "artist_tools_track_streams" and args[0] == "spotify_track_id,isrc,streams":
            clock[0] = daily.RUN_BUDGET_SECONDS + 1
        return result

    pg.select = slow_select
    pg.upsert = slow_upsert
    page = folder(("B", 120))
    if phase == "observation":
        page["result"]["totalCount"] = 101  # Another page is still outstanding.
    client = Client(([{"result": {"added": True}}] if phase == "adds" else []) + [page])
    assert run(pg, client, max_adds=2 if phase == "adds" else 0) == 0
    row = pg.tables["artist_tools_runs"][0]
    assert row["status"] == "success" and row["finished_at"]
    assert row["details"]["budget_exhausted"] and row["details"]["repair_incomplete"]
    assert row["details"]["observation_incomplete"] == (phase in ("adds", "observation"))
    if phase == "adds":
        assert row["added_count"] == 1 and len(client.calls) == 1
    else:
        assert row["observed_count"] == 1
    output = capsys.readouterr().out
    for name in ("adds", "observation", "repair"):
        assert f"phase={name} event=start" in output
        assert f"phase={name} event=end" in output


def test_retry_replaces_stale_running_row_after_lease():
    pg = PG()
    pg.tables["artist_tools_runs"] = [{"run_date": D, "status": "running", "started_at": "old"}]
    assert run(pg, Client([folder(("B", 120))]), max_adds=0, skip_if_done=True) == 0
    assert len(pg.tables["artist_tools_runs"]) == 1
    row = pg.tables["artist_tools_runs"][0]
    assert row["status"] == "success" and row["started_at"] != "old" and row["finished_at"]


def test_bootstrap_long_retry_does_not_repeat_limited_listing_tool():
    import artist_tools_mcp as mcp

    pg = PG()
    client = Client([mcp.LongRateLimit("list_dashboard_entities", 3600)])
    assert run(pg, client) == 0
    summary = json.loads(daily.SUMMARY_PATH.read_text())
    assert summary["reconcile_rate_limited"] and summary["observation_incomplete"]
    assert summary["remaining_unsaved"] == 3
    assert [name for name, _ in client.calls] == ["list_dashboard_entities"]


@pytest.mark.parametrize("signal", [
    {"alreadyInFolder": True}, {"alreadyPresent": True}, {"duplicate": True},
    {"exists": True}, {"code": "TRACK_ALREADY_EXISTS"}, {"status": "duplicate"},
    {"error": {"code": "ALREADY_IN_FOLDER"}},
])
def test_already_present_add_continues(signal):
    pg = PG()
    pg.tables["artist_tools_saved_tracks"] = [{"spotify_track_id": "spotify-A"}]
    client = Client([{"result": {"added": False, **signal}}, {"result": {"added": True}},
                     folder(("B", 120), ("C", 125))])
    assert run(pg, client) == 0
    summary = json.loads(daily.SUMMARY_PATH.read_text())
    assert summary["status"] == "success" and summary["added"] == 1
    assert summary["observed"] == 2 and summary["fixed"] == 2
    assert summary["remaining_unsaved"] == 0
    assert {row["spotify_track_id"] for row in pg.tables["artist_tools_saved_tracks"]} == {
        "spotify-A", "spotify-B", "spotify-C"}
    assert [name for name, _ in client.calls] == ["add_entity_to_folder", "add_entity_to_folder",
                                                "list_dashboard_entities"]


@pytest.mark.parametrize("signal", [
    {"code": "FOLDER_LIMIT"}, {"code": "DAILY_CAP_REACHED"}, {"code": "QUOTA_EXCEEDED"},
    {"folderFull": True}, {"limitReached": True}, {"quotaExceeded": True},
    {"error": {"code": "FOLDER_CAPACITY_REACHED"}},
])
def test_limit_shaped_add_stops_adds_and_observes(signal):
    pg = PG()
    pg.tables["artist_tools_saved_tracks"] = [{"spotify_track_id": "spotify-A"}]
    client = Client([{"result": {"added": False, **signal}}, folder(("B", 120))])
    assert run(pg, client) == 0
    summary = json.loads(daily.SUMMARY_PATH.read_text())
    assert summary["status"] == "success" and summary["error"] is None
    assert summary["add_limit_reached"] and summary["added"] == 0
    assert summary["observed"] == 1 and summary["fixed"] == 1
    assert summary["remaining_unsaved"] == 2
    assert [name for name, _ in client.calls] == ["add_entity_to_folder", "list_dashboard_entities"]


@pytest.mark.parametrize("result", [
    {"added": False}, {"added": False, "alreadyInFolder": False, "quotaExceeded": False},
    {"status": "PENDING"}, {"message": "already in folder"}, None, [], "unexpected",
])
def test_unknown_add_shape_stops_adds_and_observes_successfully(result, monkeypatch):
    monkeypatch.setattr(daily, "MAX_UNCONFIRMED_STREAK", 1)
    pg = PG()
    pg.tables["artist_tools_saved_tracks"] = [{"spotify_track_id": "spotify-A"}]
    client = Client([{"result": result}, folder(("B", 120))])
    assert run(pg, client) == 0
    row = pg.tables["artist_tools_runs"][0]
    assert row["status"] == "success" and row["details"]["error"] is None
    assert row["details"]["adds_incomplete"] and row["details"]["add_unconfirmed"]
    assert row["observed_count"] == 1 and row["fixed_count"] == 1
    assert row["details"]["remaining_unsaved"] == 2
    assert len(pg.tables["artist_tools_saved_tracks"]) == 1
    assert [name for name, _ in client.calls] == ["add_entity_to_folder", "list_dashboard_entities"]


@pytest.mark.parametrize("result", [{"added": False}, {"status": "PENDING"}, None])
def test_unknown_add_shape_skips_track_and_keeps_adding(result):
    pg = PG()
    pg.tables["artist_tools_saved_tracks"] = [{"spotify_track_id": "spotify-A"}]
    client = Client([{"result": result}, {"result": {"added": True}}, folder(("B", 120))])
    assert run(pg, client) == 0
    details = pg.tables["artist_tools_runs"][0]["details"]
    assert details["add_unconfirmed"] and details["add_unconfirmed_count"] == 1
    assert not details["adds_incomplete"] and details["added"] == 1
    assert details["remaining_unsaved"] == 1
    assert len(pg.tables["artist_tools_saved_tracks"]) == 2
    assert [name for name, _ in client.calls] == [
        "add_entity_to_folder", "add_entity_to_folder", "list_dashboard_entities"]


def test_add_unconfirmed_diagnostic_contains_only_sanitized_shape(capsys):
    pg = PG()
    pg.tables["artist_tools_saved_tracks"] = [{"spotify_track_id": "spotify-A"}]
    response = {"added": False, "code": "FOLDER_LIMIT", "spotifyId": "private-spotify-id",
                "name": "Private Track Name", "token": "private-token", "count": 987654321,
                "message": "private free text " * 4,
                "metadata": {"ownerId": "private-owner-id", "name": "Short Name", "ok": False},
                "reason": "TOO_LONG_" * 8}
    assert run(pg, Client([{"result": response}, folder(("B", 120))])) == 0
    output = capsys.readouterr().out
    lines = [line for line in output.splitlines() if "event=add_unconfirmed" in line]
    assert len(lines) == 1
    shape = json.loads(lines[0].split("shape=", 1)[1])
    assert shape == json.loads(daily.SUMMARY_PATH.read_text())["add_unconfirmed_shape"]
    assert shape["added"] == {"type": "bool", "value": False}
    assert shape["code"] == {"type": "str", "value": "FOLDER_LIMIT"}
    assert shape["spotifyId"] == {"type": "str"}
    assert shape["name"] == {"type": "str"}
    for value in ("private-spotify-id", "Private Track Name", "private-token", "987654321",
                  "private free text", "private-owner-id", "Short Name", "TOO_LONG_"):
        assert value not in output and value not in daily.SUMMARY_PATH.read_text()


@pytest.mark.parametrize("status", ["success", "failed", "running"])
def test_retry_merge_keeps_max_counts_and_earlier_details(status):
    pg = PG()
    earlier = {"run_date": D, "status": status, "started_at": "earlier", "added_count": 176,
               "observed_count": 10, "fixed_count": 0,
               "details": {"added": 176, "error": "earlier failure", "morning": True}}
    pg.tables["artist_tools_runs"] = [earlier]
    assert run(pg, Client([folder(("B", 120))]), max_adds=0) == 0
    initial = next(rows[0] for table, rows, _ in pg.writes if table == "artist_tools_runs")
    assert initial["added_count"] == 176 and initial["observed_count"] == 10
    assert initial["details"]["morning"]
    row = pg.tables["artist_tools_runs"][0]
    assert row["added_count"] == 176 and row["observed_count"] == 10 and row["fixed_count"] == 1
    assert row["status"] == "success" and row["details"]["morning"]
    assert row["details"]["added"] == 176 and row["details"]["error"] == "earlier failure"
    retry = row["details"]["retries"][-1]
    assert retry["added"] == 0 and retry["observed"] == 1 and retry["fixed"] == 1
    assert retry["status"] == "success" and retry["error"] is None


def test_retry_details_keep_last_five_and_preserve_counts_after_failure():
    pg = PG()
    pg.tables["artist_tools_runs"] = [{"run_date": D, "status": "success", "added_count": 176,
        "observed_count": 10, "fixed_count": 4,
        "details": {"morning": True, "retries": [{"attempt": i} for i in range(5)]}}]
    assert run(pg, Client([RuntimeError("private-network-error")]), max_adds=0) == 1
    row = pg.tables["artist_tools_runs"][0]
    assert row["status"] == "failed"
    assert (row["added_count"], row["observed_count"], row["fixed_count"]) == (176, 10, 4)
    assert row["details"]["morning"]
    retries = row["details"]["retries"]
    assert len(retries) == 5 and retries[0] == {"attempt": 1}
    assert retries[-1]["status"] == "failed" and retries[-1]["added"] == 0


@pytest.mark.parametrize("started,expected", [
    (None, False), (D + "T14:59:59+00:00", False),
    (D + "T15:00:00+00:00", True), (D + "T23:59:59+00:00", True),
    ("2026-10-11T00:00:00+00:00", False),
    (D + "T18:59:59+04:00", False), (D + "T19:00:00+04:00", True),
])
def test_done_cutoff(started, expected):
    pg = PG()
    pg.tables["artist_tools_runs"] = [{"run_date": D, "status": "success", "started_at": started,
                                       "finished_at": D + "T23:00:00+00:00"}]
    assert daily.is_done(pg, D) is expected


def test_early_success_reruns():
    pg = PG()
    pg.tables["artist_tools_runs"] = [{"run_date": D, "status": "success", "started_at": D + "T03:00:00+00:00"}]
    assert run(pg, Client([folder(("B", 120))]), max_adds=0, skip_if_done=True) == 0
    assert pg.tables["artist_tools_track_streams"][0]["streams"] == 120
    assert pg.tables["artist_tools_runs"][0]["started_at"] == D + "T16:00:00+00:00"


def test_custom_done_cutoff():
    pg = PG()
    pg.tables["artist_tools_runs"] = [{"run_date": D, "status": "success", "started_at": D + "T16:00:00+00:00"}]
    assert daily.is_done(pg, D, observe_after_hour=15)
    assert not daily.is_done(pg, D, observe_after_hour=17)


@pytest.mark.parametrize("prior_status", ["success", "failed", "running"])
def test_daily_allowance(prior_status):
    pg = PG()
    pg.tables["artist_tools_saved_tracks"] = [{"spotify_track_id": "spotify-A"}]
    pg.tables["artist_tools_runs"] = [{"run_date": D, "status": prior_status, "added_count": 239}]
    client = Client([{"result": {"added": True}}, folder(("B", 120))])
    assert run(pg, client, max_adds=240) == 0
    assert [name for name, _ in client.calls] == ["add_entity_to_folder", "list_dashboard_entities"]
    assert pg.tables["artist_tools_runs"][0]["added_count"] == 240
    assert json.loads(daily.SUMMARY_PATH.read_text())["added"] == 1
    # The next attempt still observes and repairs with no add allowance left.
    client = Client([folder(("C", 130))])
    assert run(pg, client, max_adds=240) == 0
    assert [name for name, _ in client.calls] == ["list_dashboard_entities"]
    assert pg.tables["artist_tools_runs"][0]["added_count"] == 240
    assert pg.tables["artist_tools_runs"][0]["fixed_count"] == 1


def test_add_count_survives_ledger_failure():
    pg = PG()
    pg.tables["artist_tools_saved_tracks"] = [{"spotify_track_id": "spotify-A"}]
    original = pg.upsert

    def fail_ledger(table, *args):
        if table == "artist_tools_saved_tracks":
            raise RuntimeError("ledger write failed")
        return original(table, *args)

    pg.upsert = fail_ledger
    assert run(pg, Client([{"result": {"added": True}}])) == 1
    assert pg.tables["artist_tools_runs"][0]["added_count"] == 1


@pytest.mark.parametrize("new_value,expected", [(130, 130), (120, 120), (110, 120)])
def test_observation_refresh(new_value, expected):
    pg = PG()
    pg.tables["artist_tools_track_streams"] = [
        {"date": D, "spotify_track_id": "spotify-B", "isrc": "B", "streams": 120,
         "observed_at": D + "T03:00:00+00:00"},
        {"date": "2026-10-09", "spotify_track_id": "spotify-C", "isrc": "C", "streams": 999,
         "observed_at": "2026-10-09T16:00:00+00:00"}]
    assert run(pg, Client([folder(("B", new_value), ("C", 125))]), max_adds=0) == 0
    rows = pg.tables["artist_tools_track_streams"]
    assert len(rows) == 3
    assert rows[0]["streams"] == expected
    assert rows[0]["observed_at"] == D + "T16:00:00+00:00"
    assert rows[1]["streams"] == 999 and rows[2]["streams"] == 125


@pytest.mark.parametrize("start_hour,cutoff,deferred", [(3, 15, True), (15, 15, False), (16, 17, True)])
def test_repair_cutoff(start_hour, cutoff, deferred, monkeypatch):
    pg = PG()
    times = iter([datetime(2026, 10, 10, start_hour, tzinfo=timezone.utc)])
    # Crossing the cutoff while working must not make an early attempt eligible.
    monkeypatch.setattr(daily, "utcnow", lambda: next(times, datetime(2026, 10, 10, 18, tzinfo=timezone.utc)))
    client = Client([folder(("A", 110)), {"result": {"added": True}},
                     {"result": {"added": True}}, folder(("B", 120), ("C", 125))])
    assert run(pg, client, observe_after_hour=cutoff) == 0
    summary = json.loads(daily.SUMMARY_PATH.read_text())
    assert summary["repair_deferred"] is deferred
    assert summary["added"] == 2 and summary["observed"] == 2
    assert summary["fixed"] == (0 if deferred else 2)
    assert len(pg.tables["track_daily_stream_overrides"]) == (1 if deferred else 3)
    assert pg.tables["artist_tools_runs"][0]["details"]["repair_deferred"] is deferred


def test_cutoff_cli(monkeypatch):
    calls = []
    monkeypatch.setattr(daily, "database_from_env", lambda: PG())
    monkeypatch.setattr(daily, "run", lambda *a, **kw: calls.append((a, kw)) or 0)
    assert daily.main(["run"]) == 0
    assert calls[-1][1]["observe_after_hour"] == 15
    assert daily.main(["run", "--observe-after-hour", "18"]) == 0
    assert calls[-1][1]["observe_after_hour"] == 18
    for value in ("-1", "24"):
        with pytest.raises(SystemExit) as error:
            daily.main(["run", "--observe-after-hour", value])
        assert error.value.code == 2
    assert len(calls) == 2


def test_comparison_view_contract():
    sql = (Path(__file__).resolve().parents[2] / "supabase/migrations/20261126160504_add_artist_tools_vs_sot_view.sql").read_text()
    sql = " ".join(sql.lower().split())
    assert "security_invoker = true" in sql
    for column in ("observed_tracks", "matched_tracks", "equal_same_day", "equal_prev_day",
                   "higher_than_sot", "lower_than_sot", "sum_diff", "observed_from", "observed_to", "late_read"):
        assert f" as {column}" in sql
    assert "view public.artist_tools_vs_sot_daily" in sql
    assert "security_invoker = true" in sql
    for column in ("observed_tracks", "matched_tracks", "equal_same_day", "equal_prev_day",
                   "higher_than_sot", "lower_than_sot", "sum_diff", "observed_from", "observed_to", "late_read"):
        assert f"as {column}" in sql
    assert "s.isrc = a.isrc and s.date = a.date" in sql
    assert "p.isrc = a.isrc and p.date = a.date - 1" in sql
    assert "a.date >= current_date - 60" in sql and "group by a.date" in sql
    assert "time '15:00:00') at time zone 'utc'" in sql
    assert "revoke all on public.artist_tools_vs_sot_daily from public, anon, authenticated" in sql
    assert "grant select on public.artist_tools_vs_sot_daily to service_role" in sql
