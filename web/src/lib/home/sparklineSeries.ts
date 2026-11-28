/** Tiny charts have no gap labels: suppress them when continuity is unknown. */
export function continuousSparklineValues(rows: ReadonlyArray<{ date: string; value: number | null }>): number[] {
  const recent = [...rows].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30).reverse();
  if (recent.some((row, i) => row.value == null || !Number.isFinite(row.value) ||
    (i > 0 && Date.parse(`${row.date}T00:00:00Z`) - Date.parse(`${recent[i - 1].date}T00:00:00Z`) !== 86_400_000))) return [];
  return recent.map(row => row.value!);
}
