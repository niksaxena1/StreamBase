"""Read the own-catalog ingestion status before starting or replaying a run."""

import argparse
import os
import sys
from contextlib import redirect_stdout
from datetime import date

if __package__:
    from .streambase_postgrest import Postgrest
else:
    from streambase_postgrest import Postgrest


def has_run(db: Postgrest, run_date: date, *, replay: bool = False) -> bool:
    if replay:
        rows = db.select("ingestion_runs", "run_date", f"run_date=gte.{run_date}&limit=1")
        field = "run_date"
    else:
        rows = db.select("ingestion_runs", "status", f"run_date=eq.{run_date}&status=eq.success&limit=1")
        field = "status"

    if rows == []:
        return False
    if isinstance(rows, list) and len(rows) == 1 and isinstance(rows[0], dict):
        value = rows[0].get(field)
        if not replay and value == "success":
            return True
        if replay and isinstance(value, str) and date.fromisoformat(value) >= run_date:
            return True
    raise ValueError("Unexpected ingestion status response")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-date", type=date.fromisoformat, required=True)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--historical", action="store_true")
    args = parser.parse_args()
    if args.force and not args.historical:
        print("false")
        return

    url = os.environ.get("SUPABASE_URL", "").strip()
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not key:
        raise SystemExit("Missing Supabase credentials for ingestion precheck")
    db = Postgrest(url, key, timeout_s=15, max_retries=2)
    try:
        # PostgREST retry diagnostics must not contaminate the one-line result
        # consumed by GitHub Actions; reserve stdout for true/false only.
        with redirect_stdout(sys.stderr):
            found = has_run(db, args.run_date, replay=args.historical)
    except Exception as exc:
        raise SystemExit(f"Could not verify ingestion status ({type(exc).__name__})") from exc
    if args.historical and found:
        raise SystemExit("Historical ingestion is unsafe after an ingestion attempt on or after the requested date")
    print("true" if found else "false")


if __name__ == "__main__":
    main()
