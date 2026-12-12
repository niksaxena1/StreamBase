export function isTodayUtc(date: string, now = new Date()): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date === now.toISOString().slice(0, 10);
}

export function healthRepairEntryMode(runDate: string | null, now = new Date()): "read_only" | "provider" | "manual" {
  if (!runDate) return "read_only";
  return isTodayUtc(runDate, now) ? "provider" : "manual";
}

export function filterActionableIsrcs<T extends { isrc: string }>(
  tracks: T[],
  submitted: string[],
): string[] {
  const allowed = new Set(tracks.map((track) => track.isrc.trim().toUpperCase()));
  return [...new Set(submitted.map((isrc) => isrc.trim().toUpperCase()).filter((isrc) => allowed.has(isrc)))];
}

export function hasUnverifiedWarningMembers(
  details: Record<string, unknown> | null | undefined,
  sample: unknown[],
  countKey: string,
): boolean {
  const count = Number(details?.[countKey]);
  return Number.isFinite(count) && count > sample.length;
}

export function parseProviderCount(value: unknown): number | null {
  if (value == null || (typeof value === "string" && !value.trim())) return null;
  const count = Number(value);
  return Number.isFinite(count) && Number.isInteger(count) && count >= 0 ? count : null;
}

export function unresolvedWarningTracks<T extends { isrc: string }>(tracks: T[], corrected: Set<string>): T[] {
  return tracks.filter((track) => !corrected.has(track.isrc.trim().toUpperCase()));
}

export function healthWarningsCacheTag(runDate: string): string {
  return `health-warnings-${runDate}`;
}

export function healthRepairCacheTags(runDate: string): string[] {
  return ["health", healthWarningsCacheTag(runDate)];
}

export function repairSavedMessage(recomputeError: string | null, keptCount: number): string {
  const saved = recomputeError ? "Saved, but totals were not updated" : "Saved";
  return keptCount > 0 ? `${saved}; ${keptCount} existing correction${keptCount === 1 ? " was" : "s were"} kept` : saved;
}
