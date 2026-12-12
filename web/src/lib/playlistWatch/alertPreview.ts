import type { FollowerHistoryPoint } from "@/lib/playlistWatch/history";

export type AlertPreviewInput = {
  history: FollowerHistoryPoint[];
  minAbsoluteJump: number | null;
  minPercentJump: number | null;
  comparisonWindowDays: number;
};

export type AlertPreviewResult = {
  checkedDays: number;
  triggerCount: number;
  latestTrigger: {
    date: string;
    followers: number;
    baseline: number;
    absoluteJump: number;
    percentJump: number | null;
  } | null;
  needsMoreHistory: boolean;
};

export function roundFollowerAverage(value: number): number {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction < 0.5) return floor;
  if (fraction > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

function isConsecutiveWindow(rows: FollowerHistoryPoint[], currentDate: string): boolean {
  const current = new Date(`${currentDate}T00:00:00Z`);
  return rows.every((row, index) => {
    const expected = new Date(current);
    expected.setUTCDate(expected.getUTCDate() - (rows.length - index));
    return row.date === expected.toISOString().slice(0, 10);
  });
}

export function buildAlertPreview(input: AlertPreviewInput): AlertPreviewResult {
  const windowDays = Math.max(1, Math.min(30, Math.round(input.comparisonWindowDays || 7)));
  const ordered = [...input.history].sort((a, b) => a.date.localeCompare(b.date));
  const triggers: NonNullable<AlertPreviewResult["latestTrigger"]>[] = [];
  let checkedDays = 0;

  for (let index = windowDays; index < ordered.length; index += 1) {
    const current = ordered[index];
    const baselineRows = ordered.slice(index - windowDays, index);
    if (!current || baselineRows.length < windowDays || !isConsecutiveWindow(baselineRows, current.date)) continue;
    checkedDays += 1;
    const baseline = roundFollowerAverage(
      baselineRows.reduce((sum, row) => sum + row.followers, 0) / baselineRows.length,
    );
    const absoluteJump = current.followers - baseline;
    const percentJump = baseline > 0 ? (absoluteJump / baseline) * 100 : null;
    if (input.minAbsoluteJump !== null && absoluteJump < input.minAbsoluteJump) continue;
    if (input.minPercentJump !== null && (percentJump === null || percentJump < input.minPercentJump)) continue;
    triggers.push({
      date: current.date,
      followers: current.followers,
      baseline,
      absoluteJump,
      percentJump,
    });
  }

  return {
    checkedDays,
    triggerCount: triggers.length,
    latestTrigger: triggers.at(-1) ?? null,
    needsMoreHistory: checkedDays === 0,
  };
}
