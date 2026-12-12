import { fetchAllPages, type PageResult } from "@/lib/library/paging";

export function loadCollectionMembers<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<T[]> {
  return fetchAllPages(fetchPage);
}
