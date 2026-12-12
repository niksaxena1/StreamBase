import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SettingsTracksProvider, SettingsTrackStatus } from "./SettingsTracksContext";

describe("settings picker track payload", () => {
  it("keeps the initial HTML in a loading state without serializing the catalog", () => {
    const html = renderToStaticMarkup(createElement(SettingsTracksProvider, null, createElement(SettingsTrackStatus)));
    expect(html).toContain("Loading track pickers");
    expect(html).not.toContain("allTracks");
  });
});
