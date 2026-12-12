export function intelSnapshotRunDates(latestRunDate: string, weekAgoRunDate: string | null): string[] {
  return weekAgoRunDate ? [...new Set([latestRunDate, weekAgoRunDate])] : [latestRunDate];
}
