export type HomeDateStat = {
  date: string;
  daily_streams: number | null;
  [key: string]: unknown;
};

function dayOrdinal(date: string): number | null {
  const time = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date
    ? time / 86_400_000
    : null;
}

export function addHomeDateStats<T extends HomeDateStat>(rows: T[]): Array<T & {
  moving_avg_7d: number | null;
  wow_growth_pct: number | null;
}> {
  return rows.map((row, index) => {
    const ordinal = dayOrdinal(row.date);
    const window = index >= 6 ? rows.slice(index - 6, index + 1) : [];
    const completeWindow = ordinal != null && window.length === 7 && window.every((point, offset) =>
      point.daily_streams != null && Number.isFinite(point.daily_streams) && dayOrdinal(point.date) === ordinal - (6 - offset),
    );
    const movingAvg = completeWindow
      ? Math.round((window.reduce((sum, point) => sum + Number(point.daily_streams), 0) / 7) * 100) / 100
      : null;
    const previousWeek = index >= 7 ? rows[index - 7] : null;
    const wowGrowth = previousWeek && row.daily_streams != null && ordinal != null && dayOrdinal(previousWeek.date) === ordinal - 7 && previousWeek.daily_streams != null && previousWeek.daily_streams > 0
      ? Math.round(((row.daily_streams - previousWeek.daily_streams) / previousWeek.daily_streams) * 10000) / 100
      : null;
    return { ...row, moving_avg_7d: movingAvg, wow_growth_pct: wowGrowth };
  });
}

export function rowsForDateScope<T>(rows: T[], loadedScope: string | null, selectedScope: string): T[] {
  return loadedScope === selectedScope ? rows : [];
}
