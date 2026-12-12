export function positiveDailyStreamValue(daily: number | null): number {
  return daily != null && Number.isFinite(daily) && daily > 0 ? daily : 0;
}
