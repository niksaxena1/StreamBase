export function distributionDrillRange(mode: "cumulative" | "exclusive", min: number, max: number | null, label: string) {
  return { min, max: mode === "cumulative" ? null : max, label };
}
