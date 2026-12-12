import { describe, expect, it } from "vitest";
import { exactComboboxOption } from "./comboboxModel";

describe("exactComboboxOption", () => {
  it("resolves a matching label and rejects unresolved typed text", () => {
    const options = [{ value: "alpha", label: "Alpha" }, { value: "beta", label: "Beta" }];
    expect(exactComboboxOption(options, " Beta ")?.value).toBe("beta");
    expect(exactComboboxOption(options, "Beta typo")).toBeNull();
  });
});
