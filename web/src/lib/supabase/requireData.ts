import { queryErrorMessage } from "./rpcErrors";

/**
 * Returns the rows of a Supabase response, or throws when the read failed.
 * supabase-js resolves failed reads with `data: null`, so `data ?? []` turns a
 * timeout into an empty list. Use this wherever an empty result would be shown,
 * cached, or used to decide a write. `what` names the read for the error message.
 */
export function requireData<T>(
  result: { data: T; error: unknown },
  what: string,
): T {
  if (result.error) throw new Error(`Could not load ${what}: ${queryErrorMessage(result.error)}`);
  return result.data;
}

/** For writes: throws when the write failed. */
export function requireOk(result: { error: unknown }, what: string): void {
  if (result.error) throw new Error(`Could not ${what}: ${queryErrorMessage(result.error)}`);
}

/** Override-dependent caches require a real revision from the selected schema. */
export function requireOverrideVersion(result: { data: string | null; error: unknown }): string {
  const version = requireData(result, "stream override version");
  if (!version) throw new Error("Missing stream override version");
  return version;
}
