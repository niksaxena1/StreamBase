import { addDaysISO, dataDateFromRunDate, SOT_DATA_LAG_DAYS } from "@/lib/sotDates";

export function resolveScatterSelection(args: {
  datasetMode: "own" | "competitor";
  requestedDataDate: string | null;
  latestDataDate: string | null;
  latestRunDate: string | null;
  latestTrackRunDate?: string | null;
  rollbackRunDate: string | null;
}) {
  let selectedDataDate = args.requestedDataDate ?? args.latestDataDate;
  let selectedRunDate = selectedDataDate ? addDaysISO(selectedDataDate, SOT_DATA_LAG_DAYS) : args.latestRunDate;
  if (args.datasetMode === "competitor" && !args.requestedDataDate && args.latestTrackRunDate) {
    selectedRunDate = args.latestTrackRunDate;
    selectedDataDate = dataDateFromRunDate(args.latestTrackRunDate);
  }
  if (args.rollbackRunDate && selectedRunDate && selectedRunDate > args.rollbackRunDate) {
    selectedRunDate = args.rollbackRunDate;
    selectedDataDate = dataDateFromRunDate(args.rollbackRunDate);
  }
  return { selectedDataDate, selectedRunDate };
}
