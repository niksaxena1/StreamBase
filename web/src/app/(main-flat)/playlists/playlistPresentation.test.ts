import { describe, expect, it } from "vitest";
import { finiteNumber, formatPlaylistDirection, playlistPeriodHeadline, playlistTrackLabel } from "./playlistPresentation";

describe("playlist direction display", () => {
  it("uses the newest aggregated period value for the metric headline", () => {
    const monthlyAggregate = Array.from({ length: 28 }, () => 100).reduce((sum, value) => sum + value, 0);
    expect(playlistPeriodHeadline(monthlyAggregate)).toBe(2800);
  });
  it.each([null, undefined, 0, -0, NaN, Infinity, -Infinity])("mutes unavailable or zero movement (%s)", (value) => {
    expect(formatPlaylistDirection(value)).toEqual({ text: "—", color: "var(--sb-muted)" });
  });

  it("formats positive and negative movement with one sign", () => {
    expect(formatPlaylistDirection(1200)).toEqual({ text: "+1,200", color: "var(--sb-positive)" });
    expect(formatPlaylistDirection(-1200)).toEqual({ text: "-1,200", color: "var(--sb-negative, var(--sb-error))" });
  });

  it("uses the supplied revenue formatter without adding a second sign", () => {
    expect(formatPlaylistDirection(-2.5, (value) => `${value} USD`).text).toBe("-2.5 USD");
    expect(formatPlaylistDirection(2.5, (value) => `${value} USD`).text).toBe("+2.5 USD");
  });

  it("keeps missing measurements distinct from a measured zero", () => {
    expect(finiteNumber(null)).toBeNull();
    expect(finiteNumber(NaN)).toBeNull();
    expect(finiteNumber(0)).toBe(0);
  });
});

describe("playlist track identity", () => {
  it("includes all credited names, title, and stable ISRC", () => {
    expect(playlistTrackLabel({ artist_names: ["One", "Two"], name: "Title", isrc: "TEST123" }))
      .toBe("One, Two – Title (TEST123)");
  });

  it("provides readable fallbacks for missing metadata", () => {
    expect(playlistTrackLabel({ artist_names: null, name: null, isrc: "TEST123" }))
      .toBe("Unknown artist – Untitled track (TEST123)");
  });
});
