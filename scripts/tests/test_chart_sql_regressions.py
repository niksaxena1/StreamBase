from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def test_upload_friday_rank_uses_selected_snapshot_and_keeps_absence_null():
    sql = (ROOT / "supabase/migrations/20261212203936_fix_playlist_watch_chart_reference.sql").read_text()
    assert "ref_snapshot as" in sql
    assert "left join charts.entries re" in sql
    assert "re.snapshot_date = rs.snapshot_date" in sql
    assert "array_agg(h.position order by h.snapshot_date desc)" not in sql
