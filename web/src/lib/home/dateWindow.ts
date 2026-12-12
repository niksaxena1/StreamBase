export type DailyDateValue = { date: string; daily_streams: number | null };

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function deriveDateWindowMetrics<T extends DailyDateValue>(rows: T[]) {
  const byDate = new Map(rows.map((row) => [row.date, row.daily_streams]));
  return rows.map((row) => {
    let movingAvg: number | null = null;
    const window = Array.from({ length: 7 }, (_, offset) => byDate.get(addDays(row.date, -offset)));
    if (window.every((value) => value != null && Number.isFinite(value))) {
      movingAvg = Math.round((window.reduce<number>((sum, value) => sum + value!, 0) / 7) * 100) / 100;
    }

    const previous = byDate.get(addDays(row.date, -7));
    const wowGrowth = previous != null && Number.isFinite(previous) && previous > 0 && row.daily_streams != null
      ? Math.round(((row.daily_streams - previous) / previous) * 10000) / 100
      : null;
    return { ...row, moving_avg_7d: movingAvg, wow_growth_pct: wowGrowth };
  });
}

// Stable reference: a fresh [] on every render would retrigger effects that watch the rows.
const NO_ROWS: never[] = [];

/** Rows only count for the playlist they were loaded for. */
export function rowsForDateScope<T>(rows: T[], loadedScope: string | null, selectedScope: string): T[] {
  return loadedScope === selectedScope ? rows : NO_ROWS;
}
