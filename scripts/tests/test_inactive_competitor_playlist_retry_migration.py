from pathlib import Path


def test_onboarding_migration_rejects_inactive_retries_before_idempotent_success():
    migration = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "20261212205302_reject_inactive_competitor_playlist_retry.sql"
    )
    sql = migration.read_text(encoding="utf-8")
    inactive_guard = "IF v_playlist.playlist_key IS NOT NULL AND NOT v_playlist.is_active THEN"
    retry_return = "'already_exists', TRUE"

    assert inactive_guard in sql
    assert "ERRCODE = '23505'" in sql
    assert sql.index(inactive_guard) < sql.index(retry_return)
    assert "REVOKE ALL ON FUNCTION competitor.onboard_competitor" in sql
    assert "TO service_role" in sql
