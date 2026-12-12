export function estimateDateRevenue(dailyStreams: number | null, payoutPerStreamUsd: number, rateAvailable = true): number | null {
  return rateAvailable && dailyStreams != null ? dailyStreams * payoutPerStreamUsd : null;
}
