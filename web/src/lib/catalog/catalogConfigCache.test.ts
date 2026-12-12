import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidateTag = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidateTag }));

import { invalidateCatalogConfigArtistsCache } from "./catalogConfigCache";

beforeEach(() => revalidateTag.mockClear());

describe("catalog config cache invalidation", () => {
  it("expires the cached artist config after a successful in-house update", () => {
    invalidateCatalogConfigArtistsCache();
    expect(revalidateTag).toHaveBeenCalledWith(expect.stringMatching(/^supabase-catalog-config-artists-artists-/), { expire: 0 });
  });
});
