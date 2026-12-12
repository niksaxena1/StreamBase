import type { SupabaseClient } from "@supabase/supabase-js";
import { recentStreamFloor } from "@/lib/streamHistoryBounds";
import { requireData } from "@/lib/supabase/requireData";

type StreamDb = Pick<SupabaseClient, "from">;
type RunQuery = <T>(query: () => PromiseLike<T>) => PromiseLike<T>;
type SnapshotDates = { latest: string | null; previous: string | null };

const EFFECTIVE_STREAMS = "track_daily_streams_effective_public";
const runDirectly: RunQuery = (query) => query();

export async function readNetworkSnapshotDates(db: StreamDb, run: RunQuery = runDirectly): Promise<SnapshotDates> {
  const floor = recentStreamFloor();
  const dates = (before?: string) => {
    const read = db.from(EFFECTIVE_STREAMS).select("date").gte("date", floor);
    return (before ? read.lt("date", before) : read).order("date", { ascending: false }).limit(1);
  };
  const latestRows = requireData(await run(() => dates()), "latest stream date");
  const latest = (latestRows?.[0]?.date as string | undefined) ?? null;
  if (!latest) return { latest, previous: null };
  const previousRows = requireData(await run(() => dates(latest)), "previous stream date");
  return { latest, previous: (previousRows?.[0]?.date as string | undefined) ?? null };
}

export async function readNetworkTrackStreams(
  db: StreamDb, isrcs: string[], { latest, previous }: SnapshotDates, run: RunQuery = runDirectly,
) {
  const pairs = new Map<string, { total: number | null; previous: number | null }>();
  if (!latest || !isrcs.length) return new Map<string, { total: number | null; daily: number | null }>();
  const dates = previous ? [latest, previous] : [latest];
  const rows = requireData(await run(() => db.from(EFFECTIVE_STREAMS)
    .select("isrc,date,streams_cumulative").in("isrc", isrcs).in("date", dates)), "track stream snapshots");
  for (const row of rows ?? []) {
    if (row.streams_cumulative == null) continue;
    const pair = pairs.get(row.isrc) ?? { total: null, previous: null };
    if (row.date === latest) pair.total = Number(row.streams_cumulative);
    else if (row.date === previous) pair.previous = Number(row.streams_cumulative);
    pairs.set(row.isrc, pair);
  }
  return new Map([...pairs].map(([isrc, pair]) => [isrc, {
    total: pair.total,
    daily: pair.total == null || pair.previous == null ? null : Math.max(0, pair.total - pair.previous),
  }]));
}
