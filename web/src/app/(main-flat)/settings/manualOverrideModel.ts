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
