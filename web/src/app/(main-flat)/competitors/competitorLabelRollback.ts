import type { LabelRow } from "./competitorsTypes";

export function competitorLabelRollback(labelKey: string | null, labels: LabelRow[]) {
  return {
    labelKey,
    accentHex: labels.find((label) => label.label_key === labelKey)?.accent_hex ?? null,
  };
}
