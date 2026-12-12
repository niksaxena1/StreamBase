export function hasCompleteDateFieldInput(field: "day" | "month" | "year", raw: string): boolean {
  return raw.length >= (field === "year" ? 4 : 2);
}
