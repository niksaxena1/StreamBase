import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml


WORKFLOW = Path(__file__).resolve().parents[2] / ".github/workflows/rapidapi_stale_fix.yml"
STEPS = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))["jobs"]["fix"]["steps"]


@unittest.skipUnless(shutil.which("bash") and sys.platform != "win32", "Workflow shell checks require a POSIX runner")
class RapidApiStaleFixWorkflowTests(unittest.TestCase):
    def test_mock_email_preview_forces_notification_with_explicit_subject(self):
        step = next(step for step in STEPS if step.get("name") == "Check results for notification")
        script = step["run"]
        for expression, value in {
            "github.event.inputs.mock_email_preview": "true",
            "github.server_url": "https://example.invalid",
            "github.repository": "owner/repo",
            "github.run_id": "123",
        }.items():
            script = script.replace("${{ " + expression + " }}", value)
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            (root / ".artifacts").mkdir()
            (root / ".artifacts/stale_fix_summary.json").write_text(
                '{"status":"completed","fixed":8,"affected":8,"run_date":"2026-05-15",'
                '"tracks":[],"attempted":0}',
                encoding="utf-8",
            )
            output = root / "github-output"
            with patch.dict(os.environ, {"GITHUB_OUTPUT": output.as_posix()}):
                result = subprocess.run(
                    [shutil.which("bash"), "-e", "-o", "pipefail", "-c", script],
                    cwd=root,
                    capture_output=True,
                    text=True,
                )
            self.assertEqual(result.returncode, 0, result.stderr)
            contents = output.read_text(encoding="utf-8")
        self.assertIn("should_notify=true", contents)
        self.assertIn("subject=[StreamBase] Auto-fix mock email preview", contents)
