import { describe, expect, it } from "vitest";
import { canDrainSaiQueue, shouldClearConversation } from "./saiQueue";

describe("SAI conversation recovery and queue", () => {
  it("retains the current turn when replacing a deleted conversation", () => {
    expect(shouldClearConversation({ clear: false })).toBe(false);
    expect(shouldClearConversation({})).toBe(true);
  });

  it("drains queued messages after reopening a ready conversation", () => {
    expect(canDrainSaiQueue({ streaming: false, open: true, conversationId: "c1", queueLength: 1 })).toBe(true);
    expect(canDrainSaiQueue({ streaming: false, open: false, conversationId: "c1", queueLength: 1 })).toBe(false);
  });
});
