export function suggestionOverrideFields(
  suggestion: { isrc: string; code: string; suggestedStreams: number | null },
  runDate: string,
) {
  const isrc = String(suggestion.isrc ?? "").trim().toUpperCase();
  return {
    isrc,
    streams: suggestion.suggestedStreams != null && Number.isFinite(suggestion.suggestedStreams)
      ? String(Math.max(0, Math.trunc(Number(suggestion.suggestedStreams))))
      : "",
    note: `Manual override from Settings: ${suggestion.code} (run_date=${runDate}, isrc=${isrc}).`,
  };
}

export type PendingTotals = { date: string; message: string };

/**
 * Which totals rebuild is still owed after a save. A rebuild runs from its date onwards, so a
 * successful one settles an earlier failure only when it started on or before that date.
 */
export function nextPendingTotals(
  current: PendingTotals | null,
  date: string,
  recomputed: boolean,
  recomputeError: string | null,
): PendingTotals | null {
  if (recomputeError) {
    return { date: current && current.date < date ? current.date : date, message: recomputeError };
  }
  return current && recomputed && date <= current.date ? null : current;
}
