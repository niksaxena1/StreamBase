"use client";

import { useEffect, useState } from "react";

/** One short entrance, starting only when a deferred chart has visible data. */
export function useChartEntrance(ready: boolean): boolean {
  const [first, setFirst] = useState(true);
  // Start conservatively: reduced-motion users never get a frame of interpolation.
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduceMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!ready || !first) return;
    const timer = window.setTimeout(() => setFirst(false), 260);
    return () => window.clearTimeout(timer);
  }, [ready, first]);
  return ready && first && !reduceMotion;
}
