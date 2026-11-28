"use client";

import { useEffect, useMemo, useState } from "react";

import { GlassTable, TableRow, TableCell, EmptyState } from "@/components/ui/GlassTable";
import { usePayoutRate } from "@/components/payout/PayoutRateContext";
import { formatDateISO, formatInt, formatUsd } from "@/lib/format";
import { dataDateFromRunDate } from "@/lib/sotDates";
import { readStoredBool, writeStoredBool } from "@/lib/storage";
import { SilentSortHeader } from "@/components/ui/SilentSortHeader";
import { finiteNumber, formatPlaylistDirection } from "./playlistPresentation";
import { playlistDailyDelta } from "./playlistDailyDelta";

const PLAYLIST_HISTORY_DETAILS_STORAGE = {
  history30Open: "sb:playlists:details:history30_open",
} as const;

export type PlaylistHistoryRow = {
  date: string;
  track_count: number | null;
  total_streams_cumulative: number | null;
  daily_streams_net: number | null;
  missing_streams_track_count?: number | null;
};

export function PlaylistHistory30dDetails(props: { rows: PlaylistHistoryRow[] }) {
  const { streamPayoutPerStreamUsd } = usePayoutRate();
  const rows30 = useMemo(() => (props.rows ?? []).slice(0, 30), [props.rows]);

  type SortKey = "date" | "tracks" | "total" | "daily" | "revenue" | "missing";
  type SortState = { key: SortKey; asc: boolean } | null;
  const [sort, setSort] = useState<SortState>(null);

  function toggleSort(key: SortKey, defaultAsc: boolean) {
    if (!sort || sort.key !== key) {
      setSort({ key, asc: defaultAsc });
      return;
    }
    setSort({ key, asc: !sort.asc });
  }

  // Keep deltas meaningful: compute deltas based on date-desc order only.
  const trackDeltaByDate = useMemo(() => {
    const arr = [...rows30].sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
    const map = new Map<string, number | null>();
    for (let idx = 0; idx < arr.length; idx++) {
      const r = arr[idx]!;
      const prev = idx < arr.length - 1 ? arr[idx + 1]! : null;
      const delta = playlistDailyDelta(
        { date: r.date, value: r.track_count },
        prev ? { date: prev.date, value: prev.track_count } : null,
      );
      map.set(r.date, delta);
    }
    return map;
  }, [rows30]);

  const rows30Sorted = useMemo(() => {
    const out = [...rows30];
    const state = sort;
    if (!state) return out;
    out.sort((a, b) => {
      let c = 0;
      if (state.key === "date") c = String(a.date ?? "").localeCompare(String(b.date ?? ""));
      else if (state.key === "tracks") c = Number(a.track_count ?? 0) - Number(b.track_count ?? 0);
      else if (state.key === "total") c = Number(a.total_streams_cumulative ?? 0) - Number(b.total_streams_cumulative ?? 0);
      else if (state.key === "daily") c = Number(a.daily_streams_net ?? 0) - Number(b.daily_streams_net ?? 0);
      else if (state.key === "revenue") c = Number(a.total_streams_cumulative ?? 0) - Number(b.total_streams_cumulative ?? 0);
      else if (state.key === "missing") c = Number(a.missing_streams_track_count ?? 0) - Number(b.missing_streams_track_count ?? 0);
      if (c === 0) c = String(a.date ?? "").localeCompare(String(b.date ?? ""));
      return state.asc ? c : -c;
    });
    return out;
  }, [rows30, sort]);

  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(readStoredBool(PLAYLIST_HISTORY_DETAILS_STORAGE.history30Open, false));
  }, []);

  useEffect(() => {
    writeStoredBool(PLAYLIST_HISTORY_DETAILS_STORAGE.history30Open, open);
  }, [open]);

  return (
    <details
      open={open}
      onToggle={(ev) => setOpen(ev.currentTarget.open)}
      className="rounded-xl border sb-panel p-3"
      style={{ borderColor: "var(--sb-border)" }}
    >
      <summary className="list-none cursor-pointer select-none [&::-webkit-details-marker]:hidden">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <span aria-hidden="true" className="sb-details-chevron mt-0.5 flex-shrink-0 text-xs opacity-60">▸</span>
            <div className="min-w-0">
              <div className="text-[11px] font-medium uppercase tracking-wider opacity-60">
                Recent history (up to 30 snapshots)
              </div>
            </div>
          </div>
        </div>
      </summary>

      <div className="mt-3">
        <GlassTable
          headers={[
            { label: <SilentSortHeader label="Date" onClick={() => toggleSort("date", false)} /> },
            { label: <SilentSortHeader label="Tracks" onClick={() => toggleSort("tracks", false)} align="right" />, align: "right" },
            { label: "Track change", align: "right" },
            { label: <SilentSortHeader label="Total Streams" onClick={() => toggleSort("total", false)} align="right" />, align: "right" },
            { label: <SilentSortHeader label="Daily streams" onClick={() => toggleSort("daily", false)} align="right" />, align: "right" },
            { label: <SilentSortHeader label="Est. revenue (total)" onClick={() => toggleSort("revenue", false)} align="right" />, align: "right" },
            { label: <span title="Tracks not present in the catalog snapshot on this date"><SilentSortHeader label="Tracks missing streams" onClick={() => toggleSort("missing", false)} align="right" /></span>, align: "right" },
          ]}
          // Constrain height so the panel stays tidy; scroll for more.
          maxBodyHeightClassName="max-h-[320px] overflow-auto"
        >
          {rows30Sorted.map((r) => {
            const trackDelta = formatPlaylistDirection(trackDeltaByDate.get(r.date));
            const daily = formatPlaylistDirection(r.daily_streams_net);
            const total = finiteNumber(r.total_streams_cumulative);

            return (
              <TableRow key={r.date}>
                <TableCell mono>{formatDateISO(dataDateFromRunDate(r.date))}</TableCell>
                <TableCell numeric>{formatInt(finiteNumber(r.track_count))}</TableCell>
                <TableCell numeric className="text-xs" style={{ color: trackDelta.color }}>
                  {trackDelta.text}
                </TableCell>
                <TableCell numeric>{formatInt(total)}</TableCell>
                <TableCell numeric className="font-medium" style={{ color: daily.color }}>
                  {daily.text}
                </TableCell>
                <TableCell numeric>
                  {formatUsd(total == null ? null : total * streamPayoutPerStreamUsd)}
                </TableCell>
                <TableCell numeric>
                  {formatInt(finiteNumber(r.missing_streams_track_count))}
                </TableCell>
              </TableRow>
            );
          })}
          {!rows30.length && <EmptyState colSpan={7} message="No stats yet for this playlist." />}
        </GlassTable>
      </div>
    </details>
  );
}

