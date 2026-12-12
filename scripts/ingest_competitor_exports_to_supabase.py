import argparse
import csv
import hashlib
import json
import os
import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Set, Tuple

import requests

from streambase_revalidate import notify_web_revalidate
from streambase_catchup import run_catchup_smoothing
from streambase_postgrest import Postgrest, upsert_daily_streams
from streambase_home_snapshots import refresh_competitor_home_snapshots
from streambase_rate import load_stream_payout_usd

STREAM_PAYOUT_USD = 0.002
COMPETITOR_INTERPOLATION_LOOKBACK_DAYS = 14

COMPETITOR_TABLES = {
    "tracks": "competitor.tracks",
    "track_daily_streams": "competitor.track_daily_streams",
    "playlist_memberships": "competitor.playlist_memberships",
    "playlist_daily_stats": "competitor.playlist_daily_stats",
}


@dataclass(frozen=True)
class Playlist:
    playlist_key: str
    display_name: str
    label_key: str
    is_catalog: bool
    playlist_type: Optional[str]
    dashboard_url: str
    min_rows: int = 0


def utc_today() -> date:
    return datetime.now(timezone.utc).date()


def ymd(d: date) -> Tuple[str, str, str]:
    return f"{d.year:04d}", f"{d.month:02d}", f"{d.day:02d}"


def norm_isrc(s: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (s or "").strip().upper())


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def count_csv_rows(path: Path) -> int:
    with open(path, "r", encoding="utf-8-sig", newline="") as f:
        r = csv.reader(f)
        next(r, None)
        return sum(1 for _ in r)


def iter_csv_rows(path: Path) -> Iterable[dict]:
    with open(path, "r", encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)


def load_playlists_csv(path: str) -> List[Playlist]:
    out: List[Playlist] = []
    with open(path, "r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        required = {"playlist_key", "display_name", "label_key", "dashboard_url"}
        if not required.issubset(set(reader.fieldnames or [])):
            raise ValueError(f"{path} must contain columns: {', '.join(sorted(required))}")
        for row in reader:
            key = (row.get("playlist_key") or "").strip()
            name = (row.get("display_name") or "").strip()
            label_key = (row.get("label_key") or "").strip()
            url = (row.get("dashboard_url") or "").strip()
            if not key or not name or not label_key or not url:
                continue
            min_rows_raw = (row.get("min_rows") or "").strip()
            try:
                min_rows = int(min_rows_raw) if min_rows_raw else 0
            except Exception:
                min_rows = 0
            out.append(
                Playlist(
                    playlist_key=key,
                    display_name=name,
                    label_key=label_key,
                    is_catalog=(row.get("is_catalog") or "").strip().lower() in {"1", "true", "yes", "y"},
                    playlist_type=(row.get("playlist_type") or "").strip() or None,
                    dashboard_url=url,
                    min_rows=max(0, min_rows),
                )
            )
    return out


def filter_playlists_by_keys(playlists: List[Playlist], keys: set[str]) -> List[Playlist]:
    """Return only requested playlists and fail closed on a typo."""
    available = {playlist.playlist_key for playlist in playlists}
    unknown = keys - available
    if unknown:
        raise ValueError(f"Unknown playlist key(s): {', '.join(sorted(unknown))}")
    return [playlist for playlist in playlists if playlist.playlist_key in keys]


def preserve_track_first_seen(track_rows: Dict[str, dict], existing_rows: List[dict], membership_rows: List[dict] = None):
    """Keep the earliest known observation date, including recoverable membership evidence."""
    earliest = {}
    for row in existing_rows:
        isrc = norm_isrc(row.get("isrc") or "")
        first_seen = row.get("first_seen")
        if isrc and first_seen:
            earliest[isrc] = str(first_seen)
    for row in membership_rows or []:
        isrc = norm_isrc(row.get("isrc") or "")
        valid_from = row.get("valid_from")
        if isrc and valid_from and (isrc not in earliest or str(valid_from) < earliest[isrc]):
            earliest[isrc] = str(valid_from)
    for isrc, track in track_rows.items():
        previous = earliest.get(isrc)
        if previous and previous < track["first_seen"]:
            track["first_seen"] = previous


def load_track_first_seen(pg: Postgrest, track_rows: Dict[str, dict], isrcs: List[str]):
    # Large competitor playlists would produce request targets tens of KB long.
    for offset in range(0, len(isrcs), 200):
        batch = isrcs[offset:offset + 200]
        isrc_filter = f"isrc=in.({','.join(batch)})"
        existing = pg.select_all("tracks", "isrc,first_seen", isrc_filter, order="isrc.asc")
        memberships = pg.select_all("playlist_memberships", "isrc,valid_from", isrc_filter, order="id.asc")
        preserve_track_first_seen({isrc: track_rows[isrc] for isrc in batch}, existing, memberships)


def reject_out_of_order_export(pg: Postgrest, run_date: date) -> None:
    today = utc_today()
    if run_date > today:
        raise SystemExit("Competitor export date is in the future")
    if run_date < today and pg.select("ingestion_runs", "run_date", f"run_date=gt.{run_date}&limit=1"):
        raise SystemExit("Competitor export cannot change memberships after a newer ingestion attempt")


def plan_membership_changes(active_rows: List[dict], today_isrcs: Set[str], run_date: date):
    """Split additions, ordinary closures, and additions retracted on the same day."""
    active_isrcs = {str(row["isrc"]) for row in active_rows}
    additions = today_isrcs - active_isrcs
    removed = active_isrcs - today_isrcs
    close_rows = []
    retract_rows = []
    for row in active_rows:
        if str(row["isrc"]) in removed:
            if date.fromisoformat(str(row["valid_from"])[:10]) == run_date:
                retract_rows.append(row)
            else:
                close_rows.append(row)
    return additions, close_rows, retract_rows


def has_complete_playlist_coverage(expected_keys: Set[str], present_keys: Set[str]) -> bool:
    return expected_keys.issubset(present_keys)


def has_complete_run_coverage(expected_keys: Set[str], stats_rows: List[dict], run_id: int) -> bool:
    present_keys = {
        str(row["playlist_key"])
        for row in stats_rows
        if str(row.get("source_run_id")) == str(run_id)
    }
    return has_complete_playlist_coverage(expected_keys, present_keys)


def date_batches(start: date, end: date, batch_days: int) -> List[Tuple[date, date]]:
    if batch_days < 1:
        raise ValueError("batch_days must be at least 1")
    batches: List[Tuple[date, date]] = []
    cursor = start
    while cursor <= end:
        batch_end = min(cursor + timedelta(days=batch_days - 1), end)
        batches.append((cursor, batch_end))
        cursor = batch_end + timedelta(days=1)
    return batches


def normalize_competitor_analytics(pg: Postgrest, run_date: date, run_id: Optional[int] = None) -> dict:
    """Repair bounded stale runs and rebuild derived stats from effective snapshots.

    Raw stream snapshots are never updated here. The interpolation RPC writes only
    to competitor.track_daily_stream_overrides, and both aggregate refreshes read
    competitor.track_daily_streams_effective_public.
    """
    interpolation_start = run_date - timedelta(days=COMPETITOR_INTERPOLATION_LOOKBACK_DAYS)
    overrides_written = 0
    tracks_affected = 0
    rebased = 0
    reconciled = 0

    # Drop auto-interp overrides that upstream corrections made obsolete, so the
    # interpolation pass below re-evaluates those days against the fresh raw data.
    try:
        reconciled = int(
            pg.rpc(
                "spotibase_reconcile_auto_overrides",
                {"p_start_date": interpolation_start.isoformat(), "p_end_date": run_date.isoformat()},
            )
            or 0
        )
        if reconciled:
            print(f"INFO Reconciled {reconciled} obsolete auto-interp override(s)")
    except Exception as reconcile_err:
        print(f"WARN Could not reconcile auto overrides: {reconcile_err}")

    try:
        interpolation = pg.rpc(
            "spotibase_interpolate_stale_streams",
            {
                "p_start_date": interpolation_start.isoformat(),
                "p_end_date": run_date.isoformat(),
                "p_max_run_days": COMPETITOR_INTERPOLATION_LOOKBACK_DAYS,
            },
        )
        if isinstance(interpolation, list) and interpolation:
            overrides_written = int(interpolation[0].get("overrides_written") or 0)
            tracks_affected = int(interpolation[0].get("tracks_affected") or 0)
        print(
            f"INFO Competitor interpolation through {run_date}: "
            f"{overrides_written} override(s), {tracks_affected} track(s)"
        )
    except Exception as interpolation_err:
        # Current-day stats still need normalization, especially when a playlist is
        # first added and has no previous aggregate total.
        print(f"WARN Could not interpolate competitor stale runs: {interpolation_err}")

    # Permanent downward counter revisions (fraud purges): once the lower level
    # has persisted, ramp the effective series into the new basis instead of
    # leaving a one-day cliff. Runs after interpolation so transient dips are
    # already handled; only auto-% overrides are ever replaced.
    try:
        rebase = pg.rpc(
            "spotibase_rebase_downward_revisions",
            {"p_start_date": interpolation_start.isoformat(), "p_end_date": run_date.isoformat()},
        )
        if isinstance(rebase, list) and rebase:
            rebased = int(rebase[0].get("overrides_written") or 0)
        if rebased:
            print(f"INFO Re-based {rebase[0].get('tracks_affected')} track(s), {rebased} override(s)")
    except Exception as rebase_err:
        print(f"WARN Could not re-base downward revisions: {rebase_err}")

    # Catch-up smoothing (SpotOnTrack lag then a catch-up day) runs last so it sees the
    # series after reconcile / interpolation / rebase. Warn-and-continue; a mass-change
    # refusal is surfaced as a 'catchup_needs_review' ingestion warning.
    catchup = run_catchup_smoothing(pg, run_date, run_id=run_id, universe="competitor")
    catchup_start = catchup["earliest"]

    recompute_start = interpolation_start if (overrides_written or rebased or reconciled) else run_date
    if catchup_start is not None and catchup_start < recompute_start:
        recompute_start = catchup_start
    recomputed = pg.rpc(
        "spotibase_recompute_playlist_daily_stats_cascade",
        {
            "p_start_date": recompute_start.isoformat(),
            "p_end_date": run_date.isoformat(),
        },
    )
    print(f"INFO Recomputed competitor.playlist_daily_stats for {recompute_start}..{run_date}: {recomputed}")

    return {
        "overrides_written": overrides_written,
        "tracks_affected": tracks_affected,
        "recompute_start": recompute_start.isoformat(),
        "catchup_tracks_smoothed": sum(int(r.get("tracks_smoothed") or 0) for r in catchup["applied_rows"]),
        "catchup_needs_review": len(catchup["review_rows"]),
        "recomputed_days": int(recomputed or 0),
    }


def build_playlist_stats_row(
    *,
    run_date: str,
    playlist_key: str,
    streams_by_isrc: Dict[str, int],
    all_isrcs: Set[str],
    previous_total: Optional[int],
    source_run_id: int,
) -> dict:
    total = sum(int(v) for v in streams_by_isrc.values())
    # A newly onboarded playlist has no previous tracked snapshot. Its existing
    # lifetime total is a baseline, not streams earned on the onboarding day.
    daily = 0 if previous_total is None else total - int(previous_total)
    return {
        "date": run_date,
        "playlist_key": playlist_key,
        "track_count": len(all_isrcs),
        "total_streams_cumulative": total,
        "daily_streams_net": daily,
        "est_revenue_total": total * STREAM_PAYOUT_USD,
        "est_revenue_daily_net": daily * STREAM_PAYOUT_USD,
        "missing_streams_track_count": len(all_isrcs - set(streams_by_isrc)),
        "source_run_id": source_run_id,
    }


def insert_memberships_idempotent(pg: Postgrest, rows: List[dict]):
    """Insert active playlist membership rows, tolerating already-active rows.

    Competitor exports can be rerun after a previous attempt failed halfway.
    The table intentionally has a partial unique index that permits only one
    active (valid_to is null) row per playlist/isrc. A duplicate should mean
    "already active", not "the whole daily export is broken".
    """
    if not rows:
        return
    try:
        pg.insert("playlist_memberships", rows)
        return
    except RuntimeError as exc:
        if "23505" not in str(exc) and "duplicate key value" not in str(exc):
            raise

    # Fallback path for reruns/partial prior failures: retry row-by-row and
    # swallow only active-membership duplicate conflicts.
    for row in rows:
        try:
            pg.insert("playlist_memberships", [row])
        except RuntimeError as exc:
            msg = str(exc)
            if "competitor_playlist_memberships_active_uq" in msg or "duplicate key value" in msg:
                continue
            raise


def parse_stream_value(raw: object) -> Optional[int]:
    s = str(raw or "").strip()
    if not s:
        return None
    try:
        return int(float(s.replace(",", "")))
    except Exception:
        return None


def parse_release_date(raw: object) -> Optional[str]:
    s = str(raw or "").strip()
    if not s:
        return None
    try:
        return date.fromisoformat(s).isoformat()
    except ValueError:
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config/competitor_playlists.csv")
    ap.add_argument("--exports-dir", default="exports")
    ap.add_argument("--run-date", default="")
    ap.add_argument(
        "--only-playlist-keys",
        default="",
        help="Comma-separated playlist keys to ingest (useful for targeted bootstraps)",
    )
    args = ap.parse_args()

    supabase_url = os.environ.get("SUPABASE_URL", "").strip()
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url or not service_key:
        raise SystemExit("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY")

    run_date = date.fromisoformat(args.run_date) if args.run_date else utc_today()
    prev_date = run_date - timedelta(days=1)
    y, m, d = ymd(run_date)
    day_dir = Path(args.exports_dir) / y / m / d
    if not day_dir.exists():
        raise SystemExit(f"Expected exports for {run_date} at {day_dir} (not found)")

    configured_playlists = load_playlists_csv(args.config)
    playlists = configured_playlists
    only_playlist_keys = {key.strip() for key in args.only_playlist_keys.split(",") if key.strip()}
    if only_playlist_keys:
        playlists = filter_playlists_by_keys(playlists, only_playlist_keys)
    pg = Postgrest(supabase_url, service_key, schema="competitor")
    reject_out_of_order_export(pg, run_date)

    # health_config lives in the public schema, so the rate needs a public client.
    global STREAM_PAYOUT_USD
    STREAM_PAYOUT_USD = load_stream_payout_usd(Postgrest(supabase_url, service_key))

    existing = pg.select("ingestion_runs", "id,status", f"run_date=eq.{run_date.isoformat()}")
    if existing:
        run_id = int(existing[0]["id"])
        pg.patch(
            "ingestion_runs",
            {"status": "running", "started_at": datetime.now(timezone.utc).isoformat()},
            f"id=eq.{run_id}",
        )
    else:
        created = pg.insert(
            "ingestion_runs",
            [{"run_date": run_date.isoformat(), "status": "running"}],
        )
        run_id = int(created[0]["id"])

    all_track_rows: Dict[str, dict] = {}
    stats_rows: List[dict] = []

    for playlist in playlists:
        csv_path = day_dir / f"{playlist.playlist_key}.csv"
        if not csv_path.exists():
            pg.insert(
                "ingestion_warnings",
                [{
                    "run_id": run_id,
                    "run_date": run_date.isoformat(),
                    "playlist_key": playlist.playlist_key,
                    "severity": "critical",
                    "code": "missing_export",
                    "message": f"Missing export for {playlist.playlist_key}",
                }],
            )
            continue

        rows_count = count_csv_rows(csv_path)
        if playlist.min_rows and rows_count < playlist.min_rows:
            raise RuntimeError(
                f"Export row-count below configured minimum for {playlist.playlist_key}: {rows_count} < {playlist.min_rows}"
            )

        streams_by_isrc: Dict[str, int] = {}
        all_isrcs: Set[str] = set()
        for row in iter_csv_rows(csv_path):
            isrc = norm_isrc(row.get("isrc") or "")
            if not isrc:
                continue
            all_isrcs.add(isrc)
            all_track_rows[isrc] = {
                "isrc": isrc,
                "name": (row.get("name") or "").strip() or None,
                "release_date": parse_release_date(row.get("release_date")),
                "first_seen": run_date.isoformat(),
                "last_seen": run_date.isoformat(),
            }
            streams = parse_stream_value(row.get("spotify_streams_total"))
            if streams is None:
                continue
            streams_by_isrc[isrc] = streams

        ordered_isrcs = sorted(all_isrcs)
        load_track_first_seen(pg, all_track_rows, ordered_isrcs)
        pg.upsert("tracks", [all_track_rows[isrc] for isrc in ordered_isrcs], on_conflict="isrc")
        upsert_daily_streams(
            pg,
            [
                {
                    "date": run_date.isoformat(),
                    "isrc": isrc,
                    "streams_cumulative": streams,
                    "est_revenue_total": streams * STREAM_PAYOUT_USD,
                    "source_run_id": run_id,
                }
                for isrc, streams in streams_by_isrc.items()
            ],
            run_date,
        )

        previous = pg.select(
            "playlist_daily_stats",
            "total_streams_cumulative",
            f"playlist_key=eq.{playlist.playlist_key}&date=eq.{prev_date.isoformat()}",
        )
        previous_total = int(previous[0]["total_streams_cumulative"]) if previous else None
        stats_rows.append(
            build_playlist_stats_row(
                run_date=run_date.isoformat(),
                playlist_key=playlist.playlist_key,
                streams_by_isrc=streams_by_isrc,
                all_isrcs=all_isrcs,
                previous_total=previous_total,
                source_run_id=run_id,
            )
        )

        active_rows = pg.select_all(
            "playlist_memberships",
            "id,isrc,valid_from",
            f"playlist_key=eq.{playlist.playlist_key}&valid_to=is.null",
            order="id.asc",
        )
        today_isrcs = all_isrcs
        new_isrcs, close_rows, retract_rows = plan_membership_changes(active_rows, today_isrcs, run_date)
        insert_memberships_idempotent(
            pg,
            [
                {
                    "playlist_key": playlist.playlist_key,
                    "isrc": isrc,
                    "valid_from": run_date.isoformat(),
                }
                for isrc in sorted(new_isrcs)
            ],
        )
        for row in close_rows:
            pg.patch("playlist_memberships", {"valid_to": prev_date.isoformat()}, f"id=eq.{row['id']}")
        for row in retract_rows:
            pg.delete("playlist_memberships", f"id=eq.{row['id']}")

        pg.insert(
            "raw_exports",
            [{
                "run_id": run_id,
                "playlist_key": playlist.playlist_key,
                "object_key": str(csv_path).replace("\\", "/"),
                "rows_count": rows_count,
                "file_sha256": sha256_file(csv_path),
            }],
        )

    pg.upsert("playlist_daily_stats", stats_rows, on_conflict="date,playlist_key")

    # Surface raw staleness (tracks whose cumulative snapshot did not move vs yesterday)
    # before the bounded interpolation pass repairs the effective series.
    try:
        stale = pg.rpc("spotibase_stale_summary", {"p_date": run_date.isoformat()})
        if stale:
            snapshot_tracks = int(stale[0].get("snapshot_tracks") or 0)
            stale_raw = int(stale[0].get("stale_raw") or 0)
            if snapshot_tracks and stale_raw > max(200, snapshot_tracks // 20):
                pg.insert(
                    "ingestion_warnings",
                    [{
                        "run_id": run_id,
                        "run_date": run_date.isoformat(),
                        "playlist_key": None,
                        "severity": "warn",
                        "code": "competitor_tracks_stale",
                        "message": (
                            f"{stale_raw} of {snapshot_tracks} competitor tracks have an unchanged "
                            f"cumulative snapshot vs {prev_date.isoformat()} (possible Spot On Track staleness)"
                        ),
                    }],
                )
            print(f"INFO Stale summary for {run_date}: {stale[0]}")
    except Exception as stale_err:
        print(f"WARN Could not compute competitor stale summary: {stale_err}")

    current_stats = pg.select_all(
        "playlist_daily_stats",
        "playlist_key,source_run_id",
        f"date=eq.{run_date.isoformat()}",
        order="playlist_key.asc",
    )
    expected_playlist_keys = {playlist.playlist_key for playlist in configured_playlists}
    current_run_keys = {
        str(row["playlist_key"])
        for row in current_stats
        if str(row.get("source_run_id")) == str(run_id)
    }
    written_keys = {row["playlist_key"] for row in stats_rows}
    missing_exports = (only_playlist_keys or expected_playlist_keys) - written_keys
    if missing_exports or not has_complete_run_coverage(expected_playlist_keys, current_stats, run_id):
        missing_keys = sorted(missing_exports | (expected_playlist_keys - current_run_keys))
        print(
            "WARN Skipping global competitor normalization for an incomplete run; "
            f"missing stats for: {', '.join(missing_keys)}"
        )
        pg.patch(
            "ingestion_runs",
            {"status": "failed", "finished_at": datetime.now(timezone.utc).isoformat()},
            f"id=eq.{run_id}",
        )
        if only_playlist_keys and not missing_exports:
            return
        raise SystemExit("Competitor day is incomplete; it remains retryable")

    normalize_competitor_analytics(pg, run_date, run_id=run_id)
    pg.patch(
        "ingestion_runs",
        {"status": "success", "finished_at": datetime.now(timezone.utc).isoformat()},
        f"id=eq.{run_id}",
    )

    # Refresh the web app's cached analytics now that new data is live.
    # normalize_competitor_analytics above completes every override mutation
    # (reconcile, interpolate, rebase) before publishing diagnostic snapshots.
    refresh_competitor_home_snapshots(pg, run_date)
    notify_web_revalidate()


if __name__ == "__main__":
    main()
