import { formatInt, formatUsd } from "@/lib/format";

/** Signed changes only: totals and current counts keep their neutral styling. */
export function catalogDirection(value: number | null | undefined, metric: "streams" | "revenue" = "streams") {
  if (value == null || !Number.isFinite(value) || value === 0) {
    return { value: null, text: "—", color: "var(--sb-muted)" };
  }
  return {
    value,
    text: `${value > 0 ? "+" : ""}${metric === "revenue" ? formatUsd(value) : formatInt(value)}`,
    color: value < 0 ? "var(--sb-negative,var(--sb-error))" : "var(--sb-positive)",
  };
}

export function catalogTrackLabel(track: { isrc: string; name: string | null; artistNames?: string[] | null }) {
  const artist = track.artistNames?.filter(Boolean).join(", ");
  if (!track.name && !artist) return track.isrc;
  return `${artist ? `${artist} – ` : ""}${track.name ?? track.isrc} (${track.isrc})`;
}
