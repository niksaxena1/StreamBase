import { describe, expect, it } from "vitest";

import { competitorLabelRollback } from "./competitorLabelRollback";

describe("rejected competitor label switches", () => {
  it("restores the persisted label and its accent together", () => {
    expect(competitorLabelRollback("label_a", [
      { label_key: "label_a", accent_hex: "aabbcc" },
    ] as never)).toEqual({ labelKey: "label_a", accentHex: "aabbcc" });
  });
});
