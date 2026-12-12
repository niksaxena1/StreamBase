import { describe, expect, it } from "vitest";
import { addVirtualCatalogKey, addVirtualCatalogRows, expandVirtualCatalogKeys } from "./virtualCatalogMemberships";

describe("virtual All Catalog membership", () => {
  it("expands the union and returns the virtual key for active Releases members", () => {
    const expanded = expandVirtualCatalogKeys(["all_catalog"]);
    expect(expanded).toEqual({ physicalKeys: ["releases", "ext"], includeVirtual: true });
    expect(addVirtualCatalogRows([{ playlist_key: "releases", isrc: "X" }], expanded.includeVirtual)).toEqual([
      { playlist_key: "releases", isrc: "X" },
      { playlist_key: "all_catalog", isrc: "X" },
    ]);
  });

  it("keeps real empty playlists empty and synthesizes the reverse lookup key", () => {
    const expanded = expandVirtualCatalogKeys(["releases"]);
    expect(addVirtualCatalogRows([], expanded.includeVirtual)).toEqual([]);
    const keys = new Set<string>();
    addVirtualCatalogKey(keys, "ext");
    expect(keys).toEqual(new Set(["ext", "all_catalog"]));
  });
});
