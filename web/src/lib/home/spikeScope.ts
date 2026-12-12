import { SOT_DATA_LAG_DAYS, addDaysISO } from "@/lib/sotDates";
import { ALL_COMPETITORS_KEY } from "@/lib/competitorContext";

export function spikeRunDateRange(datasetMode: "own" | "competitor", start: string | null, end: string | null) {
  if (!start || !end) return { start: null, end: null };
  return datasetMode === "competitor"
    ? { start, end }
    : { start: addDaysISO(start, SOT_DATA_LAG_DAYS), end: addDaysISO(end, SOT_DATA_LAG_DAYS) };
}

export function spikeHistoryKey(datasetMode: "own" | "competitor", labelKey: string | null, isrc: string) {
  return `${datasetMode}:${datasetMode === "competitor" ? labelKey ?? "none" : "own"}:${isrc.toUpperCase()}`;
}

export function isCurrentSpikeRequest(requestId: number, currentRequestId: number) {
  return requestId === currentRequestId;
}

export function spikeRpcDataset(datasetMode: "own" | "competitor"): "competitor" | "public" {
  return datasetMode === "competitor" ? "competitor" : "public";
}

export function spikeRpcLabelKey(labelKey: string | null) {
  return !labelKey || labelKey === ALL_COMPETITORS_KEY ? null : labelKey;
}
