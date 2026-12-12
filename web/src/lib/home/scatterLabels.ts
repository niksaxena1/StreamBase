export function scatterLabelMetadata(datasetMode: "own" | "competitor", row: Record<string, unknown>) {
  return datasetMode === "competitor"
    ? {
        competitor_label_key: typeof row.competitor_label_key === "string" ? row.competitor_label_key : null,
        competitor_label_name: typeof row.competitor_label_name === "string" ? row.competitor_label_name : null,
      }
    : {};
}
