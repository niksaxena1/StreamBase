import type { ReactNode } from "react";

export function SpotlightCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  const overflowClass = className.includes("overflow-visible") ? "overflow-visible" : "overflow-hidden";
  return (
    <div className={["sb-card group relative border border-transparent bg-[var(--sb-card)] dark:bg-neutral-900", overflowClass, className].join(" ")}>
      <div className="relative h-full">{children}</div>
    </div>
  );
}
