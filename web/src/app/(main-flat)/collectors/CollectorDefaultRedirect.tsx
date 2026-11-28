"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useNavigationRouter } from "@/components/shell/useNavigationRouter";
import { collectorHref } from "./collectorsUtils";

export function CollectorDefaultRedirect({ collectors, defaultValue, loadingTitle, loadingSubtitle }: {
  collectors: string[];
  defaultValue: string;
  loadingTitle: string;
  loadingSubtitle: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useNavigationRouter();
  const fallbackHref = `${pathname}${collectorHref(new URLSearchParams(searchParams.toString()), defaultValue)}`;
  useEffect(() => {
    let remembered: string | null = null;
    try { remembered = localStorage.getItem("sb:last_collector"); } catch {}
    const collector = remembered && collectors.includes(remembered) ? remembered : defaultValue;
    router.replace(`${pathname}${collectorHref(new URLSearchParams(searchParams.toString()), collector)}`, { scroll: false });
  }, [collectors, defaultValue, pathname, router, searchParams]);
  return <div className="sb-card p-6" aria-busy="true">
    <p>{loadingTitle}</p><p className="text-sm text-[var(--sb-text-muted, var(--sb-muted))]">{loadingSubtitle}</p>
    <a href={fallbackHref} className="sb-link-hover">Continue</a>
  </div>;
}
