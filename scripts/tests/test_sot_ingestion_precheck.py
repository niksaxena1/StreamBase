from datetime import date
from unittest.mock import Mock

import pytest
import requests

from scripts import sot_ingestion_precheck as precheck
from scripts.streambase_postgrest import Postgrest


@pytest.mark.parametrize("payload,expected", [([], False), ([{"status": "success"}], True)])
def test_precheck_retries_outages_before_accepting_valid_response(monkeypatch, payload, expected):
    unavailable = Mock(status_code=503, text="unavailable")
    response = Mock(status_code=200)
    response.json.return_value = payload
    get = Mock(side_effect=[unavailable, response])
    monkeypatch.setattr("scripts.streambase_postgrest.requests.request", get)
    monkeypatch.setattr("scripts.streambase_postgrest.time.sleep", Mock())

    db = Postgrest("https://example.invalid", "key", max_retries=1)
    assert precheck.has_run(db, date(2026, 12, 12)) is expected
    assert get.call_count == 2


def test_precheck_stdout_is_only_the_result_and_retry_logs_go_to_stderr(monkeypatch, capsys):
    monkeypatch.setenv("SUPABASE_URL", "https://example.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "key")
    unavailable = Mock(status_code=503, text="unavailable")
    response = Mock(status_code=200)
    response.json.return_value = []
    monkeypatch.setattr("scripts.streambase_postgrest.requests.request", Mock(side_effect=[unavailable, response]))
    monkeypatch.setattr("scripts.streambase_postgrest.time.sleep", Mock())
    def make_client(*args, **kwargs):
        kwargs["max_retries"] = 1
        return Postgrest(*args, **kwargs)

    monkeypatch.setattr(precheck, "Postgrest", make_client)
    monkeypatch.setattr("sys.argv", ["precheck", "--run-date", "2026-12-12"])

    precheck.main()

    captured = capsys.readouterr()
    assert captured.out == "false\n"
    assert "[postgrest] GET" in captured.err


@pytest.mark.parametrize("payload", [{}, None, {"error": "unavailable"}, [{"status": "failed"}]])
def test_precheck_rejects_invalid_status_payload(payload):
    db = Mock()
    db.select.return_value = payload
    with pytest.raises(ValueError, match="Unexpected ingestion status response"):
        precheck.has_run(db, date(2026, 12, 12))


def test_precheck_uses_explicit_force_but_rejects_failed_reads(monkeypatch, capsys):
    monkeypatch.setenv("SUPABASE_URL", "https://example.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "key")
    db = Mock()
    db.select.side_effect = requests.ConnectionError("offline")
    monkeypatch.setattr(precheck, "Postgrest", Mock(return_value=db))
    argv = ["precheck", "--run-date", "2026-12-12"]
    monkeypatch.setattr("sys.argv", argv)
    with pytest.raises(SystemExit, match="Could not verify ingestion status"):
        precheck.main()
    assert capsys.readouterr().out == ""

    monkeypatch.setattr("sys.argv", argv + ["--force"])
    precheck.main()
    db.select.assert_called_once()
    assert capsys.readouterr().out == "false\n"


@pytest.mark.parametrize("newer_run", [False, True])
def test_historical_ingestion_can_retry_same_day_but_rejects_newer_attempt(monkeypatch, capsys, newer_run):
    monkeypatch.setenv("SUPABASE_URL", "https://example.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "key")
    db = Mock()
    existing = ["2026-12-11"] + (["2026-12-12"] if newer_run else [])

    def select(table, fields, filters):
        assert (table, fields) == ("ingestion_runs", "run_date")
        op, value = filters.split("&")[0].split("=", 1)[1].split(".", 1)
        return [{"run_date": d} for d in existing if d > value or (op == "gte" and d == value)][:1]

    db.select.side_effect = select
    monkeypatch.setattr(precheck, "Postgrest", Mock(return_value=db))
    monkeypatch.setattr("sys.argv", ["precheck", "--run-date", "2026-12-11", "--force", "--historical"])
    if newer_run:
        with pytest.raises(SystemExit, match="Historical ingestion is unsafe"):
            precheck.main()
    else:
        precheck.main()
        assert capsys.readouterr().out == "false\n"
    db.select.assert_called_once_with("ingestion_runs", "run_date", "run_date=gt.2026-12-11&limit=1")
