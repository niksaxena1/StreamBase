import { fetchAllPages } from "@/lib/library/paging";

/** Exact counts detect a server cap smaller than the requested page and concurrent truncation. */
export async function fetchCompleteCatalogPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{
    data: T[] | null;
    count?: number | null;
    error: { message: string; code?: string } | null;
  }>,
): Promise<T[]> {
  let expected: number | null = null;
  const rows = await fetchAllPages<T>(async (from, to) => {
    const result = await fetchPage(from, to);
    if (result.error) throw Object.assign(new Error(result.error.message), { code: result.error.code });
    if (from === 0) {
      if (result.count == null || !Number.isFinite(result.count) || result.count < 0) {
        throw new Error("Incomplete catalog response: exact count unavailable.");
      }
      expected = result.count;
    }
    return result;
  }, 1000);
  if (expected != null && rows.length !== expected) throw new Error("Incomplete catalog response; please retry.");
  return rows;
}
