export function readConfigSearch(search: string, key: string): string {
  return new URLSearchParams(search).get(key) ?? "";
}

export function writeConfigSearch(search: string, key: string, value: string): string {
  const params = new URLSearchParams(search);
  if (value.trim()) params.set(key, value);
  else params.delete(key);
  const next = params.toString();
  return next ? `?${next}` : "";
}
