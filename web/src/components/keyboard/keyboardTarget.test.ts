import { describe, expect, it } from "vitest";
import { isTextEntryTarget } from "./keyboardTarget";

describe("keyboard navigation target handling", () => {
  it("leaves native select typeahead to the select", () => {
    expect(isTextEntryTarget({ tagName: "SELECT", isContentEditable: false } as unknown as EventTarget)).toBe(true);
    expect(isTextEntryTarget({ tagName: "BUTTON", isContentEditable: false } as unknown as EventTarget)).toBe(false);
  });
});
