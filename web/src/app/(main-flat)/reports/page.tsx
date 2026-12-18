import { ArrowRight, FileBarChart2, Link2, Link2Off } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { PageHeader } from "@/components/shell/PageHeader";
import { SectionEmptyState, SectionErrorState } from "@/components/ui/DataStates";
import { formatDisplayDateTimeUtc } from "@/lib/format";
import { getRequestAppContext } from "@/lib/requestAppContext.server";
import { listSharedReports } from "@/lib/reports/sharedReports.server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Reports" };

const KIND_LABEL: Record<string, string> = {
  "revenue-forecast": "Revenue and forecast",
};

export default async function ReportsPage() {
  const { user, isAdmin } = await getRequestAppContext();
  if (!user) redirect("/login");
  if (!isAdmin) redirect("/");

  const res = await listSharedReports();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        subtitle="Polished, interactive reports you can share by link with people who don’t have an account."
        icon={
          <div
            className="flex h-10 w-10 items-center justify-center rounded-lg sb-ring"
            style={{ background: "var(--sb-surface)" }}
          >
            <FileBarChart2 className="h-5 w-5" style={{ color: "var(--sb-accent)" }} />
          </div>
        }
      />

      {res.status === "error" ? (
        <SectionErrorState title="Couldn’t load reports" message={res.message} />
      ) : res.data.length === 0 ? (
        <SectionEmptyState
          title="No reports yet"
          description="Reports are added from the data side (they hold figures that must stay out of the public repo). Ask Claude to build one."
          icon={<FileBarChart2 className="h-5 w-5" />}
        />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {res.data.map((r) => (
            <li key={r.slug}>
              <Link
                href={`/reports/${r.slug}`}
                className="group flex h-full flex-col gap-4 rounded-2xl p-5 transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5"
                style={{
                  background: "var(--sb-card)",
                  border: "1px solid var(--sb-border)",
                  boxShadow: "var(--sb-shadow-soft, none)",
                }}
              >
                <div className="flex items-start gap-3">
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                    style={{ background: "var(--sb-accent-10, var(--sb-panel))", color: "var(--sb-accent)" }}
                  >
                    <FileBarChart2 className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-medium uppercase tracking-wider" style={{ color: "var(--sb-muted)" }}>
                      {KIND_LABEL[r.kind] ?? r.kind}
                    </p>
                    <h2 className="mt-0.5 font-display text-lg font-semibold tracking-tight" style={{ color: "var(--sb-text)" }}>
                      {r.title}
                    </h2>
                  </div>
                  <ArrowRight
                    className="mt-1 h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5"
                    style={{ color: "var(--sb-muted)" }}
                  />
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs" style={{ color: "var(--sb-muted)" }}>
                  <span
                    className="inline-flex items-center gap-1.5"
                    style={{ color: r.shareEnabled ? "var(--sb-positive)" : "var(--sb-muted)" }}
                  >
                    {r.shareEnabled ? <Link2 className="h-3.5 w-3.5" /> : <Link2Off className="h-3.5 w-3.5" />}
                    {r.shareEnabled ? "Shared by link" : "Sharing off"}
                  </span>
                  <span className="tabular-nums">Updated {formatDisplayDateTimeUtc(r.updatedAt)}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
