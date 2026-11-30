import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { OwnerIdentity, ownerNameMatchesId } from "./OwnerIdentity";

function markup(name: string | null, spotifyId: string | null) {
  return renderToStaticMarkup(createElement(OwnerIdentity, { name, spotifyId, fallbackId: "playlist-id", onSelect: () => {} }));
}

describe("owner identity", () => {
  it("shows a matching name/id once, keeping the owner button and a labelled Spotify icon link", () => {
    const html = markup("Owner123", "owner123");
    expect(html.match(/>Owner123</g)).toHaveLength(1);
    expect(html).not.toContain(">owner123<");
    expect(html).toContain("<button");
    expect(html).toContain('href="https://open.spotify.com/user/owner123"');
    expect(html).toContain('aria-label="Open Spotify user"');
  });

  it("keeps distinct display names and linked ids", () => {
    const html = markup("Music curator", "owner123");
    expect(html).toContain(">Music curator</button>");
    expect(html).toContain(">owner123</a>");
  });

  it("handles a missing owner without creating a button or Spotify link", () => {
    const html = markup(null, null);
    expect(html).toContain("Unknown owner");
    expect(html).toContain("playlist-id");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<a ");
  });

  it("matches case-insensitively for the owner panel too, excluding absent names", () => {
    expect(ownerNameMatchesId(" OWNER123 ", "owner123")).toBe(true);
    expect(ownerNameMatchesId("Music curator", "owner123")).toBe(false);
    expect(ownerNameMatchesId(null, "owner123")).toBe(false);
    expect(ownerNameMatchesId(null, null)).toBe(false);
  });
});
