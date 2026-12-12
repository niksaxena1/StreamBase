import json

from streambase_postgrest import Postgrest


class Response:
    status_code = 201
    content = b'[{"isrc":"TRACK1"}]'
    text = ""

    def json(self):
        return json.loads(self.content)


def test_upsert_defaults_keep_merge_behavior():
    pg = Postgrest("https://db.invalid", "key")
    calls = []
    pg._request = lambda method, url, headers, **kwargs: (calls.append((method, url, headers, kwargs)) or Response())
    assert pg.upsert("some_table", [{"id": 1}], "id") is None
    assert calls[0][2]["Prefer"] == "resolution=merge-duplicates,return=minimal"
    assert calls[0][3]["idempotent"] is True


def test_ignore_duplicate_upsert_returns_only_inserted_rows_without_retrying_ambiguous_timeout():
    pg = Postgrest("https://db.invalid", "key")
    calls = []
    pg._request = lambda method, url, headers, **kwargs: (calls.append((method, url, headers, kwargs)) or Response())
    inserted = pg.upsert(
        "track_daily_stream_overrides",
        [{"date": "2026-12-12", "isrc": "TRACK1"}],
        "date,isrc",
        ignore_duplicates=True,
        return_representation=True,
    )
    assert inserted == [{"isrc": "TRACK1"}]
    assert calls[0][2]["Prefer"] == "resolution=ignore-duplicates,return=representation"
    assert calls[0][3]["idempotent"] is False
