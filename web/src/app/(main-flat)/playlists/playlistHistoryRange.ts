import { runDateFromDataDate } from "@/lib/sotDates";

export function resolvePlaylistHistoryRange(
  startDataDate: string | undefined,
  endDataDate: string | undefined,
  rollbackRunDate: string | null,
): { startRunDate: string | null; endRunDate: string | null } {
  if (!startDataDate || !endDataDate || startDataDate > endDataDate) {
    return { startRunDate: null, endRunDate: rollbackRunDate };
  }
  const startRunDate = runDateFromDataDate(startDataDate);
  const requestedEndRunDate = runDateFromDataDate(endDataDate);
  const endRunDate = rollbackRunDate && requestedEndRunDate > rollbackRunDate
    ? rollbackRunDate
    : requestedEndRunDate;
  return { startRunDate, endRunDate };
}
