import { describe, expect, it } from "vitest";
import { scatterLabelMetadata } from "./scatterLabels";

describe("Home competitor filter labels", () => {
  it("retains label metadata on competitor scatter points", () => {
    expect(scatterLabelMetadata("competitor", { competitor_label_key: "label-a", competitor_label_name: "Label A" })).toEqual({
      competitor_label_key: "label-a",
      competitor_label_name: "Label A",
    });
  });
});
