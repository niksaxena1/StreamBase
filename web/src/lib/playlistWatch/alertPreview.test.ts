import { describe, expect, it } from "vitest";

import { buildAlertPreview } from "./alertPreview";

describe("buildAlertPreview", () => {
  it("counts historical days that would have triggered a configured spike rule", () => {
    const result = buildAlertPreview({
      comparisonWindowDays: 3,
      minAbsoluteJump: 250,
      minPercentJump: 20,
      history: [
        { date: "2026-05-20", followers: 1000, dailyDelta: null },
        { date: "2026-05-21", followers: 1010, dailyDelta: 10 },
        { date: "2026-05-22", followers: 990, dailyDelta: -20 },
        { date: "2026-05-23", followers: 1300, dailyDelta: 310 },
        { date: "2026-05-24", followers: 1320, dailyDelta: 20 },
      ],
    });

    expect(result.checkedDays).toBe(2);
    expect(result.triggerCount).toBe(1);
    expect(result.latestTrigger?.date).toBe("2026-05-23");
    expect(result.latestTrigger?.absoluteJump).toBe(300);
    expect(result.latestTrigger?.percentJump).toBeCloseTo(30);
  });

  it("reports when there is not enough history for the selected window", () => {
    const result = buildAlertPreview({
      comparisonWindowDays: 7,
      minAbsoluteJump: 100,
      minPercentJump: null,
      history: [
        { date: "2026-05-25", followers: 1000, dailyDelta: null },
        { date: "2026-05-26", followers: 1200, dailyDelta: 200 },
      ],
    });

    expect(result.checkedDays).toBe(0);
    expect(result.triggerCount).toBe(0);
    expect(result.needsMoreHistory).toBe(true);
  });

  it("rounds a half baseline up like the alert job", () => {
    // Same fixture as test_evaluate_playlist_watch_alerts.py: the average is 100.5.
    const history = Array.from({ length: 14 }, (_, index) => ({
      date: `2026-05-${String(index + 1).padStart(2, "0")}`,
      followers: index < 7 ? 100 : 101,
      dailyDelta: null,
    }));
    const preview = (followers: number) => buildAlertPreview({
      comparisonWindowDays: 14,
      minAbsoluteJump: 100,
      minPercentJump: null,
      history: [...history, { date: "2026-05-15", followers, dailyDelta: null }],
    });

    expect(preview(200).triggerCount).toBe(0);
    expect(preview(201).latestTrigger?.baseline).toBe(101);
  });

  it("requires consecutive calendar days", () => {
    const gap = buildAlertPreview({
      comparisonWindowDays: 1,
      minAbsoluteJump: 100,
      minPercentJump: null,
      history: [
        { date: "2026-11-01", followers: 100, dailyDelta: null },
        { date: "2026-11-03", followers: 300, dailyDelta: 200 },
      ],
    });
    expect(gap.checkedDays).toBe(0);
    expect(gap.triggerCount).toBe(0);
  });
});
