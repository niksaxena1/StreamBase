import { formatInt } from "@/lib/format";

export function finiteNumber(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

export function playlistPeriodHeadline(daily: number | null | undefined): number | null {
  return finiteNumber(daily);
}

export function formatPlaylistDirection(
  value: number | null | undefined,
  format: (value: number) => string = formatInt,
): { text: string; color: string } {
  const measured = finiteNumber(value);
  if (measured == null || measured === 0) return { text: "—", color: "var(--sb-muted)" };
  return {
    text: `${measured > 0 ? "+" : ""}${format(measured)}`,
    color: measured < 0 ? "var(--sb-negative, var(--sb-error))" : "var(--sb-positive)",
  };
}

export function playlistTrackLabel(track: { artist_names: string[] | null; name: string | null; isrc: string }): string {
  const artists = track.artist_names?.filter(Boolean).join(", ") || "Unknown artist";
  return `${artists} – ${track.name || "Untitled track"} (${track.isrc})`;
}
