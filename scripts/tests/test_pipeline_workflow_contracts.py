from pathlib import Path

import yaml


ROOT = Path(__file__).resolve().parents[2]


def _workflow(name):
    return yaml.safe_load((ROOT / ".github" / "workflows" / name).read_text(encoding="utf-8"))


def test_historical_competitor_rerun_skips_spotontrack_setup_and_live_sync():
    workflow = _workflow("sot_competitor_daily_pipeline.yml")
    jobs = workflow["jobs"]
    sync_job = jobs["sync_export"]
    setup_steps = [step for step in sync_job["steps"] if step.get("uses") == "./.github/actions/sot-setup"]
    assert len(setup_steps) == 1
    assert setup_steps[0]["if"] == "needs.precheck.outputs.historical != 'true'"
    live_sync = next(step for step in sync_job["steps"] if step.get("id") == "sync_dashboards")
    assert live_sync["if"] == "needs.precheck.outputs.historical != 'true'"
    live_export = next(step for step in sync_job["steps"] if step.get("id") == "export_dashboards")
    historical_restore = next(step for step in sync_job["steps"] if step.get("name") == "Restore historical competitor exports")
    assert "historical != 'true'" in live_export["if"]
    assert "historical == 'true'" in historical_restore["if"]
    assert "needs.precheck.outputs.historical != 'true'" in jobs["refresh"]["if"]
    assert "needs.precheck.outputs.historical == 'true'" in sync_job["if"]


def test_competitor_watchdog_queries_unique_run_date_and_fails_closed_on_query_error():
    workflow = _workflow("sot_competitor_ingestion_watchdog.yml")
    script = next(step["run"] for step in workflow["jobs"]["check"]["steps"]
                  if step.get("name") == "Check Competitor ingestion")
    assert "select=id,status,logs_url&run_date=eq.${RUN_DATE}&limit=1" in script
    assert "created_at" not in script
    assert 'STATUS=$(postgrest_field "$RUN_JSON" status missing)' in script
    assert 'if [ "$STATUS" = "query_error" ]; then' in script
    assert 'SUBJECT="[StreamBase] Competitor watchdog diagnostic failed for ${RUN_DATE}"' in script

