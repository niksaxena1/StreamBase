"use client";


import { directionColor, formatDirection, nullableMetricValue } from "@/lib/directionFormat";
import { useMetric } from "@/components/metrics/MetricContext";
import { usePayoutRate } from "@/components/payout/PayoutRateContext";
import { GlassTable, TableRow, TableCell, EmptyState } from "@/components/ui/GlassTable";
import { formatDateISO, formatInt, formatUsd } from "@/lib/format";
import { dataDateFromRunDate } from "@/lib/sotDates";
import { useStoredBoolState } from "@/lib/useStoredBoolState";
import { ChartCsvDownloadButton } from "@/components/charts/ChartCsvDownloadButton";
import { todayIsoDate } from "@/lib/csv";
import { HOME_DETAILS_STORAGE } from "./homeUtils";
import type { PlaylistDailyStatsRow } from "./homeTypes";

export function homeHistoryCsvDate(runDate: string): string {
  return dataDateFromRunDate(runDate);
}

export function HomeHistorySection(props: {
  history: PlaylistDailyStatsRow[];
}) {
  const { metric } = useMetric();
  const { streamPayoutPerStreamUsd } = usePayoutRate();

  const [openHistory, setOpenHistory] = useStoredBoolState(HOME_DETAILS_STORAGE.historyOpen);

  return (
    <details
      open={openHistory}
      onToggle={(ev) => setOpenHistory(ev.currentTarget.open)}
      className="rounded-xl border sb-panel p-3"
      style={{ borderColor: "var(--sb-border)" }}
    >
      <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <span className="sb-details-chevron mt-0.5 flex-shrink-0 text-xs opacity-60">▸</span>
            <div className="text-[11px] font-medium uppercase tracking-wider opacity-60">
              Recent History
            </div>
          </div>
          {openHistory ? (
            <div
              className="flex-shrink-0"
              onMouseDown={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
              onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
            >
              <ChartCsvDownloadButton
                filename={`home-history-${todayIsoDate()}.csv`}
                rows={(props.history ?? []).map((r) => ({
                  date: homeHistoryCsvDate(r.date),
                  track_count: r.track_count,
                  total_streams_cumulative: r.total_streams_cumulative,
                  daily_streams_net: r.daily_streams_net,
                }))}
                title="Download history CSV"
              />
            </div>
          ) : null}
        </div>
      </summary>

      {openHistory && <div className="mt-3">
        <GlassTable
          headers={[
            { label: "Date" },
            { label: "Tracks", align: "right" },
            { label: "Track change", align: "right" },
            { label: metric === "revenue" ? "Total Revenue" : "Total Streams", align: "right" },
            { label: metric === "revenue" ? "Daily Revenue" : "Daily Streams", align: "right" },
          ]}
          maxBodyHeightClassName="max-h-[228px] overflow-auto"
        >
          {(props.history ?? []).map((r, idx) => {
            const prev = idx < (props.history ?? []).length - 1 ? (props.history ?? [])[idx + 1] : null;
            const trackDelta = prev?.track_count != null && r.track_count != null ? r.track_count - prev.track_count : null;
            const dailyValue = nullableMetricValue(r.daily_streams_net, metric === "revenue" ? streamPayoutPerStreamUsd : 1);
            return (
              <TableRow key={r.date}>
                <TableCell mono>{formatDateISO(dataDateFromRunDate(r.date))}</TableCell>
                <TableCell numeric>{formatInt(nullableMetricValue(r.track_count))}</TableCell>
                <TableCell numeric className="w-12 pl-1 pr-0 text-xs">
                  <span style={{ color: directionColor(trackDelta) }}>{formatDirection(trackDelta)}</span>
                </TableCell>
                <TableCell numeric>
                  {metric === "revenue"
                    ? formatUsd(nullableMetricValue(r.total_streams_cumulative, streamPayoutPerStreamUsd))
                    : formatInt(nullableMetricValue(r.total_streams_cumulative))}
                </TableCell>
                <TableCell numeric className="font-medium" style={{ color: directionColor(dailyValue) }}>
                  {formatDirection(dailyValue, metric === "revenue" ? formatUsd : formatInt)}
                </TableCell>
              </TableRow>
            );
          })}
          {!props.history?.length && <EmptyState colSpan={5} message="No stats found yet" />}
        </GlassTable>
      </div>}
    </details>
  );
}
