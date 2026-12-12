import { describe, expect, it, vi } from "vitest";

import { augmentMoversWithOwnCatalog, loadOwnCatalogIsrcs } from "./loadCompetitorsIntel";
import { parseMovers } from "./parseCompetitorsIntel";

describe("top mover Own labels", () => {
  it("includes active catalog ISRCs beyond the first REST page", async () => {
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({ isrc: `USAAA${String(index).padStart(7, "0")}` }));
    const rpc = vi.fn(() => ({
      order: () => ({
        range: (from: number, to: number) => Promise.resolve({
          data: from === 0 ? firstPage : [{ isrc: "USAAA1000000" }].slice(0, to - from + 1),
          error: null,
        }),
      }),
    }));
    const ownIsrcs = await loadOwnCatalogIsrcs({ rpc } as never, "2026-12-12");
    const rows = parseMovers([{ isrc: "USAAA1000000", label_keys: ["label_a"] }]);
    expect(ownIsrcs).toHaveLength(1001);
    expect(augmentMoversWithOwnCatalog(rows, ownIsrcs)[0].label_keys).toEqual([
      "label_a", "__own_catalog__",
    ]);
  });
});
