export function isPlaylistRemovalByDate(
  row: { valid_from: string; valid_to: string | null },
  asOfRunDate: string,
): boolean {
  return row.valid_from <= asOfRunDate && row.valid_to != null && row.valid_to < asOfRunDate;
}
