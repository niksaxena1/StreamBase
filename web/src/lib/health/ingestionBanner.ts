import { dataDateFromRunDate } from "@/lib/sotDates";

export function healthHrefForRunDate(runDate: string | null): string {
  return runDate ? `/health?date=${encodeURIComponent(dataDateFromRunDate(runDate))}` : "/health";
}
