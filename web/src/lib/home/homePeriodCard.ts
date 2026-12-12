export function homePeriodCardValue(
  granularity: string,
  dailyValue: number | null,
  newestBucket: { value: number | null; _isPartial?: boolean } | undefined,
) {
  return granularity === "daily" ? dailyValue : newestBucket?.value ?? null;
}

export function homePeriodCardTitle(title: string, granularity: string, newestBucket: { _isPartial?: boolean } | undefined) {
  return granularity !== "daily" && newestBucket?._isPartial ? `${title} (partial)` : title;
}
