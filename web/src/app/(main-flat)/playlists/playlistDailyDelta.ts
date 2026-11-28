import { finiteNumber } from "./playlistPresentation";

type Snapshot = { date: string; value: number | null | undefined };

/** A daily delta requires two measured values on consecutive UTC snapshot dates. */
export function playlistDailyDelta(current: Snapshot, previous?: Snapshot | null): number | null {
  const value = finiteNumber(current.value);
  const baseline = finiteNumber(previous?.value);
  if (value == null || baseline == null || !previous) return null;
  const currentTime = Date.parse(`${current.date}T00:00:00Z`);
  const previousTime = Date.parse(`${previous.date}T00:00:00Z`);
  if (!Number.isFinite(currentTime) || !Number.isFinite(previousTime)) return null;
  if (new Date(currentTime).toISOString().slice(0, 10) !== current.date ||
      new Date(previousTime).toISOString().slice(0, 10) !== previous.date) return null;
  if (currentTime - previousTime !== 86_400_000) return null;
  return finiteNumber(value - baseline);
}
