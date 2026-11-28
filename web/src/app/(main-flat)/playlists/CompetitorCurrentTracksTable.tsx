"use client";

import { PreviewableArtwork } from "@/components/ui/PreviewableArtwork";
import Link from "@/components/shell/RouteLink";
import { useMemo, useState } from "react";

import { useCurrencyDisplay } from "@/components/currency/CurrencyDisplayContext";
import { useMetric } from "@/components/metrics/MetricContext";
import { usePayoutRate } from "@/components/payout/PayoutRateContext";
import { formatDateISO, formatInt, formatUsd } from "@/lib/format";
import { Button } from "@/components/ui/Button";
import { finiteNumber, formatPlaylistDirection, playlistTrackLabel } from "./playlistPresentation";

export type CompetitorCurrentTrackRow = {
  isrc: string;
  name: string;
  album_image_url: string | null;
  artist_names: string[] | null;
  artist_ids?: string[] | null;
  release_date?: string | null;
  total: number | null;
  daily?: number | null;
};

type SortKey = "track" | "release" | "total" | "daily";
type SortState = { key: SortKey; asc: boolean } | null;

function compareNullableNumber(a: number | null | undefined, b: number | null | undefined) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

function compareNullableDate(a: string | null | undefined, b: string | null | undefined) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a.localeCompare(b);
}

function SortHeader(props: {
  label: string;
  active: boolean;
  asc: boolean;
  align?: "left" | "right";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={[
        "inline-flex items-center gap-1 transition-opacity hover:opacity-100",
        props.align === "right" ? "justify-end" : "",
      ].join(" ")}
    >
      <span>{props.label}</span>
      {props.active ? <span>{props.asc ? "↑" : "↓"}</span> : null}
    </button>
  );
}

export function CompetitorCurrentTracksTable({ rows }: { rows: CompetitorCurrentTrackRow[] }) {
  const { metric } = useMetric();
  const { streamPayoutPerStreamUsd } = usePayoutRate();
  useCurrencyDisplay();
  const [sort, setSort] = useState<SortState>({ key: "total", asc: false });
  const [page, setPage] = useState(0);

  const displayMode = metric === "revenue" ? "revenue" : "streams";
  const sortedRows = useMemo(() => {
    const next = [...rows];
    if (!sort) return next;
    next.sort((a, b) => {
      let cmp = 0;
      if (sort.key === "track") cmp = a.name.localeCompare(b.name);
      if (sort.key === "release") cmp = compareNullableDate(a.release_date, b.release_date);
      if (sort.key === "total") {
        if (a.total == null || b.total == null) return compareNullableNumber(a.total, b.total);
        cmp = a.total - b.total;
      }
      if (sort.key === "daily") {
        if (a.daily == null || b.daily == null) return compareNullableNumber(a.daily, b.daily);
        cmp = a.daily - b.daily;
      }
      return sort.asc ? cmp : -cmp;
    });
    return next;
  }, [rows, sort]);
  const pageSize = 100;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(sortedRows.length / pageSize) - 1));
  const pageStart = currentPage * pageSize;
  const pageEnd = Math.min(pageStart + pageSize, sortedRows.length);

  function toggleSort(key: SortKey, defaultAsc: boolean) {
    setPage(0);
    setSort((current) =>
      current?.key === key ? { key, asc: !current.asc } : { key, asc: defaultAsc },
    );
  }

  function formatMetric(value: number | null | undefined) {
    const measured = finiteNumber(value);
    const metricValue = measured == null ? null : displayMode === "revenue" ? measured * streamPayoutPerStreamUsd : measured;
    const format = displayMode === "revenue" ? formatUsd : formatInt;
    return format(metricValue);
  }

  return (
    <div className="sb-card overflow-hidden">
      <div className="overflow-x-auto">
      <div className="min-w-[680px]">
      <div className="grid grid-cols-[minmax(220px,1fr)_110px_120px_120px] gap-3 border-b px-4 py-3 text-xs font-medium uppercase tracking-wider opacity-60"
        style={{ borderColor: "var(--sb-border)" }}
      >
        <SortHeader label="Track" active={sort?.key === "track"} asc={sort?.asc ?? true} onClick={() => toggleSort("track", true)} />
        <SortHeader label="Release" active={sort?.key === "release"} asc={sort?.asc ?? false} onClick={() => toggleSort("release", false)} />
        <SortHeader label={displayMode === "revenue" ? "Total revenue" : "Total streams"} active={sort?.key === "total"} asc={sort?.asc ?? false} align="right" onClick={() => toggleSort("total", false)} />
        <SortHeader label={displayMode === "revenue" ? "Daily revenue" : "Daily streams"} active={sort?.key === "daily"} asc={sort?.asc ?? false} align="right" onClick={() => toggleSort("daily", false)} />
      </div>

      <div className="max-h-[560px] overflow-auto">
        {!sortedRows.length ? <div className="px-4 py-10 text-center text-sm" style={{ color: "var(--sb-muted)" }}>No active tracks</div> : null}
        {sortedRows.slice(pageStart, pageEnd).map((row) => {
          const measuredDaily = finiteNumber(row.daily);
          const daily = formatPlaylistDirection(
            measuredDaily == null ? null : displayMode === "revenue" ? measuredDaily * streamPayoutPerStreamUsd : measuredDaily,
            displayMode === "revenue" ? formatUsd : formatInt,
          );
          return (
          <div key={row.isrc} className="grid grid-cols-[minmax(220px,1fr)_110px_120px_120px] items-center gap-3 px-4 py-2 text-sm">
            <div className="flex min-w-0 max-w-[28rem] items-center gap-3">
              {row.album_image_url ? (
                <PreviewableArtwork src={row.album_image_url} alt={row.name} width={32} height={32} className="h-8 w-8 shrink-0 rounded-lg object-cover sb-ring" label={row.name} />
              ) : (
                <div className="h-8 w-8 shrink-0 rounded-lg bg-white/10 sb-ring" />
              )}
              <div className="min-w-0">
                <Link href={`/catalog?isrc=${encodeURIComponent(row.isrc)}`} className="block max-w-[28rem] truncate font-medium transition-colors sb-link-hover" title={playlistTrackLabel(row)}>
                  {playlistTrackLabel(row)}
                </Link>
                <div className="truncate text-xs opacity-60">
                  {(row.artist_names ?? []).map((artistName, idx) => {
                    const artistId = row.artist_ids?.[idx];
                    return (
                      <span key={`${row.isrc}-${artistId ?? artistName}-${idx}`}>
                        {idx > 0 ? ", " : null}
                        {artistId ? <Link href={`/catalog?artist_id=${encodeURIComponent(artistId)}`} className="transition-colors sb-link-hover">{artistName}</Link> : artistName}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="font-mono text-xs opacity-70">{row.release_date ? formatDateISO(row.release_date) : "—"}</div>
            <div className="text-right tabular-nums whitespace-nowrap font-mono text-xs font-medium">{formatMetric(row.total)}</div>
            <div
              className="text-right tabular-nums whitespace-nowrap font-mono text-xs font-medium"
              style={{ color: daily.color }}
            >
              {daily.text}
            </div>
          </div>
          );
        })}
      </div>
      </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs" style={{ borderColor: "var(--sb-border)" }}>
        <span className="tabular-nums" aria-live="polite">
          {sortedRows.length ? `${formatInt(pageStart + 1)}–${formatInt(pageEnd)} of ${formatInt(sortedRows.length)}` : "0 of 0"}
        </span>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button>
          <Button type="button" variant="ghost" disabled={pageEnd >= sortedRows.length} onClick={() => setPage(currentPage + 1)}>Next</Button>
        </div>
      </div>
    </div>
  );
}
