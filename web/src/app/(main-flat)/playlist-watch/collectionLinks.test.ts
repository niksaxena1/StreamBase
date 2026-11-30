import { describe, expect, it } from "vitest";

import { collectionSlug, collectionUrlValue, normalizeSelection, resolveSelection, type PlaylistWatchCollection } from "./collectionsModel";
import type { PlaylistWatchRow } from "./playlistWatchClientModel";

const collection = (id: string, name: string): PlaylistWatchCollection => ({
  id, name, color: null, sortOrder: 0, playlistIds: ["playlist"], members: [],
});
const tg = collection("b4a823c3-49b0-4214-9ad6-8a35518de487", "TG Ads");

describe("collection URL links", () => {
  it.each([
    ["TG Ads", "tg-ads"],
    ["  DHH / Ads & Music!  ", "dhh-ads-music"],
    ["HG---Ads_2026", "hg-ads-2026"],
    ["---", ""],
  ])("slugifies %j", (name, slug) => {
    expect(collectionSlug(name)).toBe(slug);
  });

  it("writes a unique slug and resolves both slug and old UUID to the same id", () => {
    expect(collectionUrlValue(tg.id, [tg])).toBe("tg-ads");
    expect(normalizeSelection("tg-ads", [tg])).toBe(tg.id);
    expect(normalizeSelection(tg.id, [tg])).toBe(tg.id);
  });

  it("uses UUIDs for every colliding collection and rejects the ambiguous slug", () => {
    const duplicate = collection("e5b785d9-81cf-4094-b645-0247ebcd655c", "TG / ADS");
    const collections = [tg, duplicate];
    for (const c of collections) {
      expect(collectionUrlValue(c.id, collections)).toBe(c.id);
      expect(normalizeSelection(c.id, collections)).toBe(c.id);
    }
    expect(normalizeSelection("tg-ads", collections)).toBe("all");
  });

  it.each(["All", "Unassigned", "!@!"])("uses the id for reserved or empty slug %j", (name) => {
    const c = collection(tg.id, name);
    expect(collectionUrlValue(c.id, [c])).toBe(c.id);
    expect(normalizeSelection(c.id, [c])).toBe(c.id);
  });

  it("keeps All and Unassigned tokens and sends unknown values to All", () => {
    expect(normalizeSelection("all", [tg])).toBe("all");
    expect(normalizeSelection("unassigned", [tg])).toBe("unassigned");
    expect(collectionUrlValue("unassigned", [tg])).toBe("unassigned");
    expect(collectionUrlValue("all", [tg])).toBe("all");
    expect(normalizeSelection("missing", [tg])).toBe("all");
    expect(normalizeSelection(undefined, [tg])).toBe("all");
  });

  it("prefers legacy ids over slugs that resemble another collection's id", () => {
    const other = collection("tg-ads", "Other");
    expect(collectionUrlValue(tg.id, [tg, other])).toBe(tg.id);
    expect(normalizeSelection("tg-ads", [tg, other])).toBe(other.id);
  });

  it("applies existing hidden-collection fallback after resolving a slug", () => {
    const active = [{ spotifyPlaylistId: "playlist", watchStatus: "active" }] as PlaylistWatchRow[];
    expect(resolveSelection("tg-ads", active, [tg])).toBe(tg.id);
    expect(resolveSelection("tg-ads", [], [tg])).toBe("all");
  });
});
