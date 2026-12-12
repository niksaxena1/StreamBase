export type CompetitorEffectiveTotal = { isrc: string; streams_cumulative: number | string | null };

export const COMPETITOR_FALLBACK_STREAMS_SOURCE = "track_daily_streams_effective_public";

export function competitorFallbackDeltas(
  latestRows: CompetitorEffectiveTotal[],
  previousRows: CompetitorEffectiveTotal[],
): Map<string, number | null> {
  const previousByIsrc = new Map(previousRows.map((row) => [row.isrc, finiteTotal(row.streams_cumulative)]));
  return new Map(latestRows.map((row) => {
    const latest = finiteTotal(row.streams_cumulative);
    const previous = previousByIsrc.get(row.isrc);
    return [row.isrc, latest == null || previous == null ? null : latest - previous];
  }));
}

function finiteTotal(value: number | string | null): number | null {
  if (value == null || (typeof value === "string" && !value.trim())) return null;
  const total = Number(value);
  return Number.isFinite(total) ? total : null;
}
