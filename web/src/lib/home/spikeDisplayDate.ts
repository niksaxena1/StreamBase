import { dataDateFromRunDate } from "@/lib/sotDates";

export function spikeDisplayDate(runDate: string, datasetMode?: "own" | "competitor"): string;
export function spikeDisplayDate(runDate: string | undefined, datasetMode?: "own" | "competitor"): string | undefined;
export function spikeDisplayDate(runDate: string | undefined, datasetMode?: "own" | "competitor") {
  return runDate && datasetMode !== "competitor" ? dataDateFromRunDate(runDate) : runDate;
}
