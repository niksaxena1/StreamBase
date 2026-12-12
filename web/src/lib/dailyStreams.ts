/**
 * Daily-stream derivation shared by Home and Playlists.
 *
 * Own catalog: daily = today's cumulative − yesterday's cumulative. The roster is
 * stable, so the diff is the real day-over-day movement.
 *
 * Competitor: the cumulative total jumps whenever a playlist is first tracked or a
 * previously missing track total is backfilled, which would report a track's entire
 * lifetime streams as one day's growth. The stored `daily_streams_net` is computed
 * per-track and membership-aware (see
 * supabase/migrations/20260727024514_add_competitor_playlist_stats_recompute.sql), so it is the correct source.
 */

/** Minimal row shape; both Home and Playlists row types satisfy it structurally. */
export type DailyStreamSourceRow = {
  date?: string;
  total_streams_cumulative: number | null;
  daily_streams_net?: number | null;
  history_source?: "live" | "archive";
};

/** True when both rows carry dates and are more than one calendar day apart (the diff would be several days of streams). */
function spansGap(row: DailyStreamSourceRow, previous: DailyStreamSourceRow | undefined): boolean {
  if (!row.date || !previous?.date) return false;
  const a = Date.parse(`${row.date.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${previous.date.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.round((a - b) / 86_400_000) > 1;
}

/** A stored delta equal to the cumulative total is the first snapshot of a series (nothing to subtract). */
function isFirstSnapshotDelta(row: DailyStreamSourceRow): boolean {
  const net = row.daily_streams_net;
  const total = row.total_streams_cumulative;
  return net != null && total != null && Number(net) === Number(total) && Number(total) > 0;
}

function safeNum(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * @param rowsDesc History rows, newest first.
 * @returns One value per row (newest first). Own-catalog's oldest row is `null`
 *   because it has no predecessor to diff against.
 */
export function dailyStreamValuesForDataset(
  rowsDesc: DailyStreamSourceRow[],
  datasetMode: "own" | "competitor",
): Array<number | null> {
  if (datasetMode === "competitor") {
    return rowsDesc.map((row) => safeNum(row.daily_streams_net));
  }

  return rowsDesc.map((row, index) => {
    if (index >= rowsDesc.length - 1) return null;
    if (spansGap(row, rowsDesc[index + 1])) return null;
    return safeNum(row.total_streams_cumulative) - safeNum(rowsDesc[index + 1]?.total_streams_cumulative);
  });
}

/**
 * Daily values for the opt-in own-catalog archive. Archived rows use their
 * quality-filtered stored deltas; live rows retain normal cumulative diffs.
 * At the archive/live seam, use the live row's stored delta instead of
 * subtracting counters produced by different systems.
 */
export function dailyStreamValuesForMixedOwnHistory(
  rowsDesc: DailyStreamSourceRow[],
): Array<number | null> {
  return rowsDesc.map((row, index) => {
    const previous = index < rowsDesc.length - 1 ? rowsDesc[index + 1] : null;
    // A stored delta is only valid against the day before it. Across a gap of more than one day (e.g. the missing
    // 23 Dec 2025 .. 23 Jan 2026) it would be several days of streams, so it is a gap, never a point.
    if (spansGap(row, previous ?? undefined)) return null;
    if (row.history_source === "archive") return row.daily_streams_net ?? null;
    if (previous?.history_source === "live") {
      return safeNum(row.total_streams_cumulative) - safeNum(previous.total_streams_cumulative);
    }
    // First live row after the archive: its stored "delta" has no predecessor, so ingestion stored the whole
    // catalog total (about 2.1 billion) as that day's streams. That is not a daily value.
    if (isFirstSnapshotDelta(row)) return null;
    return row.daily_streams_net ?? null;
  });
}

/**
 * Trailing average of the most recent `windowDays` daily values, skipping nulls.
 * Returns null when there is nothing to average.
 */
export function trailingDailyAverage(
  values: Array<number | null>,
  windowDays = 7,
): number | null {
  const usable = values.filter((v): v is number => v != null).slice(0, windowDays);
  if (!usable.length) return null;
  return usable.reduce((sum, v) => sum + v, 0) / usable.length;
}

/** MA7 for the latest daily window; any unknown day makes the window unknown. */
export function completeTrailingDailyAverage(values: Array<number | null>, windowDays = 7): number | null {
  if (values.length < windowDays) return null;
  const window = values.slice(0, windowDays);
  if (window.some((value) => value == null || !Number.isFinite(value))) return null;
  return window.reduce<number>((sum, value) => sum + value!, 0) / windowDays;
}
