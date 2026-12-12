export type ChartAxisZoomValues = { daily: boolean; collector: boolean };

export function restoreChartAxisZoomAfterFailure(previous: ChartAxisZoomValues): ChartAxisZoomValues {
  return { daily: previous.daily, collector: previous.collector };
}
