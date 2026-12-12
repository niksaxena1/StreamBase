import { fetchAllPages, type PageResult } from "@/lib/library/paging";

export type SettingsStreamOverrideRow = {
  id: number;
  date: string;
  isrc: string;
  streams_cumulative_override: number;
  note: string | null;
  created_by: string | null;
  created_at: string | null;
};

export function fetchAllSettingsStreamOverrides(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<SettingsStreamOverrideRow>>,
) {
  return fetchAllPages(fetchPage, 1000, 1000);
}
