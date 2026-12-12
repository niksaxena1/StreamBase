import { fetchAllPages, type PageResult } from "@/lib/library/paging";

export async function loadCollectionMembers<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<{ data: T[] | null; error: { message: string } | null }> {
  try {
    return { data: await fetchAllPages(fetchPage), error: null };
  } catch (error) {
    return { data: null, error: { message: error instanceof Error ? error.message : "collection members read failed" } };
  }
}
