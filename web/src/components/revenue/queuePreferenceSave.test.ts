import { describe, expect, it } from "vitest";
import { queuePreferenceSave } from "./queuePreferenceSave";

describe("revenue decimal preference saves", () => {
  it("sends rapid selections in order so a late earlier save cannot win", async () => {
    const queue = { current: Promise.resolve() };
    const saved: string[] = [];
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    let releaseFirst!: () => void;
    const first = queuePreferenceSave(queue, () => new Promise<void>((resolve) => {
      markStarted();
      releaseFirst = () => { saved.push("muted"); resolve(); };
    }));
    const second = queuePreferenceSave(queue, async () => { saved.push("hidden"); });
    await started;
    expect(saved).toEqual([]);
    releaseFirst();
    await Promise.all([first, second]);
    expect(saved).toEqual(["muted", "hidden"]);
  });
});
