import { formatInt } from "./format";

/** Preserve unknown measurements before scaling streams to revenue. */
export function nullableMetricValue(value: number | null | undefined, multiplier = 1): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const result = value * multiplier;
  return Number.isFinite(result) ? result : null;
}

export function directionColor(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value === 0) return "var(--sb-muted)";
  return value < 0 ? "var(--sb-negative, var(--sb-error))" : "var(--sb-positive)";
}

export function formatDirection(value: number | null | undefined, format: (n: number) => string = formatInt): string {
  if (value == null || !Number.isFinite(value) || value === 0) return "—";
  return `${value > 0 ? "+" : ""}${format(value)}`;
}
