import { addDaysISO, SOT_DATA_LAG_DAYS } from "@/lib/sotDates";

export function homeHistoryEndRunDate(customEnd: string | null, rollbackRunDate: string | null) {
  const customRunDate = customEnd ? addDaysISO(customEnd, SOT_DATA_LAG_DAYS) : null;
  if (customRunDate && rollbackRunDate) return customRunDate < rollbackRunDate ? customRunDate : rollbackRunDate;
  return customRunDate ?? rollbackRunDate;
}

export function homePresetRangePatch(range: number) {
  return { range: String(range), start: null, end: null } as const;
}

export function clipHomeCustomRange<T extends { date: string }>(rows: T[], start?: string, end?: string) {
  if (!start || !end) return rows;
  return rows.filter((row) => row.date >= start && row.date <= end);
}
