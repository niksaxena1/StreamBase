/** PostgREST returns at most this many rows per request. */
export const POSTGREST_PAGE_SIZE = 1000;

/** Safety stop so a bad response can never loop forever (50 pages = 50k rows). */
const MAX_PAGES = 50;

export type PageResult<T> = { data: T[] | null; error: { message: string } | null };

/**
 * Reads every row in key order, one page at a time, each page starting after the
 * last key of the previous one. Unlike offset paging, rows inserted or removed
 * between pages can't shift a page boundary, so nothing is skipped or repeated.
 * `keyOf` must return a unique, strictly ascending key (the sort column).
 */
export async function fetchAllByKeyset<T>(
  fetchAfter: (afterKey: string | null, limit: number) => PromiseLike<PageResult<T>>,
  keyOf: (row: T) => string,
  pageSize: number = POSTGREST_PAGE_SIZE,
): Promise<T[]> {
  const rows: T[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await fetchAfter(after, pageSize);
    if (error) throw new Error(error.message);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    const next = keyOf(batch[batch.length - 1]);
    if (next === after) break; // keys not advancing: stop rather than loop
    after = next;
  }
  return rows;
}

/**
 * Reads every row by walking `.range(from, to)` pages until one comes back
 * shorter than the page size. `fetchPage` gets inclusive range bounds.
 */
export async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize: number = POSTGREST_PAGE_SIZE,
  maxPages: number = MAX_PAGES,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    if (page === maxPages - 1) throw new Error(`Page limit reached before all rows were loaded (${rows.length}+).`);
  }
  return rows;
}

/**
 * Like `fetchAllPages`, but stops after `maxRows` rows: the last page's range is
 * clipped so no more than `maxRows` rows are requested in total. Use it in place of
 * `.limit(n)` when `n` can exceed the 1,000-row cap. `fetchPage` must build a fresh
 * query on every call (supabase-js builders are not safe to re-run).
 */
export async function fetchPagesUpTo<T>(
  maxRows: number,
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  pageSize: number = POSTGREST_PAGE_SIZE,
): Promise<T[]> {
  if (maxRows <= 0) return [];
  return fetchAllPages<T>(
    (from, to) =>
      from >= maxRows ? Promise.resolve({ data: [], error: null }) : fetchPage(from, Math.min(to, maxRows - 1)),
    pageSize,
  );
}
