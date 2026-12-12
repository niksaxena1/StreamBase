import type { WarningRow } from "./types";
import { addDaysISO } from "@/lib/sotDates";

export function healthHistoryStartDate(todayUtc: string): string {
  return addDaysISO(todayUtc, -29);
}

export function selectRunForDate<T extends { run_date?: unknown }>(
  recentRuns: T[],
  requestedRunDate: string | null,
  exactRun: T | null,
): T | undefined {
  if (!requestedRunDate) return undefined;
  return recentRuns.find((run) => String(run.run_date).slice(0, 10) === requestedRunDate) ??
    (exactRun && String(exactRun.run_date).slice(0, 10) === requestedRunDate ? exactRun : undefined);
}

export function countActiveDetectedWarnings(
  detectedByCode: Record<string, number>,
  activeWarnings: WarningRow[],
  interestingCodes: ReadonlySet<string>,
): number {
  const activeByCode: Record<string, number> = {};
  for (const warning of activeWarnings) {
    if (
      (warning.severity === "critical" || warning.severity === "warn") &&
      interestingCodes.has(warning.code)
    ) {
      activeByCode[warning.code] = (activeByCode[warning.code] ?? 0) + 1;
    }
  }
  return Object.entries(detectedByCode).reduce(
    (sum, [code, count]) => sum + Math.min(Number(count ?? 0), activeByCode[code] ?? 0),
    0,
  );
}
