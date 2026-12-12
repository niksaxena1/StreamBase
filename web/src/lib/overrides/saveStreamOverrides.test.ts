import { describe, expect, it, vi } from "vitest";
import { saveStreamOverrides, type StreamOverrideRow } from "./saveStreamOverrides";

const row = (isrc: string): StreamOverrideRow => ({
  date: "2026-12-12",
  isrc,
  streams_cumulative_override: 10,
  note: "n",
  created_by: "u",
});

function client(opts: { saved: string[]; upsertError?: object; rpcErrors?: (object | null)[] }) {
  const rpc = vi.fn(async () => ({ error: opts.rpcErrors?.shift() ?? null }));
  const upsert = vi.fn(() => ({
    select: async () => ({
      data: opts.upsertError ? null : opts.saved.map((isrc) => ({ isrc })),
      error: opts.upsertError ?? null,
    }),
  }));
  return { svc: { from: () => ({ upsert }), rpc } as never, rpc, upsert };
}

describe("saveStreamOverrides", () => {
  it("throws when the save itself fails and does not rebuild totals", async () => {
    const c = client({ saved: [], upsertError: { message: "nope" } });
    await expect(saveStreamOverrides(c.svc, "2026-12-12", [row("A")], { recompute: true })).rejects.toThrow("nope");
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it("retries a failed rebuild once, then reports it", async () => {
    const timeout = { message: "statement timeout" };
    const c = client({ saved: ["A"], rpcErrors: [timeout, timeout] });
    const result = await saveStreamOverrides(c.svc, "2026-12-12", [row("A")], { recompute: true });
    expect(c.rpc).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ savedIsrcs: ["A"], keptIsrcs: [], recomputeError: "statement timeout" });

    const recovers = client({ saved: ["A"], rpcErrors: [timeout, null] });
    const ok = await saveStreamOverrides(recovers.svc, "2026-12-12", [row("A")], { recompute: true });
    expect(ok.recomputeError).toBeNull();
  });

  it("reports rows kept because an override already existed", async () => {
    const c = client({ saved: ["B"] });
    const result = await saveStreamOverrides(c.svc, "2026-12-12", [row("A"), row("B")], {
      recompute: true,
      keepExisting: true,
    });
    expect(c.upsert).toHaveBeenCalledWith(expect.anything(), { onConflict: "date,isrc", ignoreDuplicates: true });
    expect(result.keptIsrcs).toEqual(["A"]);
  });
});
