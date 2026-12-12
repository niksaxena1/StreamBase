import { describe, expect, it } from "vitest";

import { accentColorDistance } from "@/lib/competitorAccentPalette";
import { applyResolvedLabelAccents } from "@/lib/competitorLabelAccents";

import { buildSeriesColorMap, comparisonRowDestination, hasSelectedHistoryError, parseComparisonSelection } from "./competitorComparisonAdapter";
import type { LabelRow } from "./competitorsTypes";

function label(key: string, accent: string): LabelRow {
  return {
    label_key: key,
    display_name: key,
    is_active: true,
    accent_hex: accent,
  };
}

describe("buildSeriesColorMap", () => {
  it("uses resolved accents for chart and table series colors", () => {
    const labels = applyResolvedLabelAccents([label("atlast", "fd0280"), label("selected", "db0c0c")]);
    const colors = buildSeriesColorMap(labels);
    expect(colors.atlast).toMatch(/^#/);
    expect(colors.selected).toBe("#db0c0c");
    expect(accentColorDistance(colors.atlast!.slice(1), "db0c0c")).toBeGreaterThanOrEqual(0.33);
  });
});

describe("comparison selection and row navigation", () => {
  it("keeps an explicitly empty label selection empty", () => {
    expect(parseComparisonSelection("", new Set(["own", "beta"]))).toEqual([]);
    expect(parseComparisonSelection(null, new Set(["own", "beta"]))).toBeNull();
  });

  it("gates comparisons when any selected dataset history failed", () => {
    expect(hasSelectedHistoryError(["__own_catalog__", "beta"], { ownCatalog: false, competitors: true })).toBe(true);
    expect(hasSelectedHistoryError(["__own_catalog__"], { ownCatalog: false, competitors: true })).toBe(false);
  });

  it("opens each comparison row in its own dataset and clicked playlist", () => {
    expect(comparisonRowDestination("__own_catalog__")).toEqual({ mode: "own", href: "/catalog" });
    expect(comparisonRowDestination("beta", "beta-main")).toEqual({ mode: "competitor", href: "/playlists?playlist_key=beta-main" });
  });
});
