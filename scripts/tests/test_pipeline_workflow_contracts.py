from pathlib import Path
import subprocess
import sys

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


def test_competitor_replay_has_dependencies_and_a_live_storage_producer():
    steps = _workflow("sot_competitor_daily_pipeline.yml")["jobs"]["sync_export"]["steps"]
    by_name = {step.get("name"): step for step in steps}
    dependencies = by_name["Install historical replay dependency"]
    restore = by_name["Restore historical competitor exports"]
    upload = by_name["Save live competitor exports for replay"]
    assert steps.index(dependencies) < steps.index(restore)
    assert set(dependencies["if"].split(" && ")) == set(restore["if"].split(" && "))
    assert "requests==" in dependencies["run"]
    assert upload["env"]["SUPABASE_STORAGE_PREFIX"] == restore["env"]["SUPABASE_STORAGE_PREFIX"]
    assert "steps.export_dashboards.outcome == 'success'" in upload["if"]
    assert steps.index(upload) > steps.index(by_name["Ingest competitor exports into Supabase"])
    for label in ("Record sync/export started", "Record sync/export result"):
        assert "historical != 'true'" in by_name[label]["if"]


def test_watchdog_malformed_status_response_is_a_query_error():
    workflow = _workflow("sot_competitor_ingestion_watchdog.yml")
    script = next(step["run"] for step in workflow["jobs"]["check"]["steps"] if step.get("id") == "check")
    parser = script.split("<<'PY'\n", 1)[1].split("\nPY\n", 1)[0]
    for body, expected in (("<html>bad gateway</html>", "query_error"), ("[]", "missing")):
        result = subprocess.run([sys.executable, "-c", parser, body, "status", "missing"],
                                check=True, capture_output=True, text=True)
        assert result.stdout == expected + "\n"

