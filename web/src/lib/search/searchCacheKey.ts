import { createHash } from "node:crypto";

export function searchQueryDigest(query: string): string {
  return createHash("sha256").update(query.trim().toLowerCase(), "utf8").digest("hex");
}
