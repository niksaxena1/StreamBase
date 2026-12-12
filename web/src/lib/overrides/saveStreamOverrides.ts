import type { supabaseService } from "@/lib/supabase/service";
import { queryErrorMessage } from "@/lib/supabase/rpcErrors";

type ServiceClient = ReturnType<typeof supabaseService>;

export type StreamOverrideRow = {
  date: string;
  isrc: string;
  streams_cumulative_override: number;
  note: string;
  created_by: string;
};

export type SaveStreamOverridesResult = {
  /** ISRCs actually written. Shorter than the input when `keepExisting` skipped some. */
  savedIsrcs: string[];
  /** ISRCs left alone because they already had an override for that date. */
  keptIsrcs: string[];
  /** Set when the overrides were saved but playlist and artist totals were not rebuilt. */
  recomputeError: string | null;
};

/**
 * Saves overrides for one date and rebuilds the totals that depend on them.
 * Throws when nothing was saved. The rebuild is a separate step and can time out
 * after the save has committed; it is retried once (it is idempotent) and then
 * reported in `recomputeError`, so callers must not claim full success.
 */
export async function saveStreamOverrides(
  svc: ServiceClient,
  date: string,
  rows: StreamOverrideRow[],
  options: { recompute: boolean; keepExisting?: boolean },
): Promise<SaveStreamOverridesResult> {
  const { data, error } = await svc
    .from("track_daily_stream_overrides")
    .upsert(rows, { onConflict: "date,isrc", ignoreDuplicates: options.keepExisting === true })
    .select("isrc");
  if (error) throw new Error(queryErrorMessage(error));

  const saved = new Set((data ?? []).map((row) => row.isrc));
  const keptIsrcs = rows.map((row) => row.isrc).filter((isrc) => !saved.has(isrc));
  const recomputeError =
    options.recompute && saved.size > 0 ? await recomputeTotalsFrom(svc, date) : null;

  return { savedIsrcs: [...saved], keptIsrcs, recomputeError };
}

/** Rebuilds playlist and artist totals from `date` on. Returns the error text, or null. */
export async function recomputeTotalsFrom(svc: ServiceClient, date: string): Promise<string | null> {
  let message: string | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await svc.rpc("spotibase_recompute_playlist_daily_stats_cascade", {
      p_start_date: date,
    });
    if (!error) return null;
    message = queryErrorMessage(error);
  }
  return message;
}
