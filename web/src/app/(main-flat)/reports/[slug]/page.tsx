import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ReportShareBar } from "@/components/reports/ReportShareBar";
import { SharedReportBody } from "@/components/reports/SharedReportBody";
import { SectionErrorState } from "@/components/ui/DataStates";
import { getRequestAppContext } from "@/lib/requestAppContext.server";
import { getSharedReportBySlug } from "@/lib/reports/sharedReports.server";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ slug: string }> };

export const metadata: Metadata = { title: "Report" };

export default async function ReportPage(props: PageProps) {
  const { user, isAdmin } = await getRequestAppContext();
  if (!user) redirect("/login");
  if (!isAdmin) redirect("/");

  const { slug } = await props.params;
  const res = await getSharedReportBySlug(slug);
  if (res.status === "error") {
    return <SectionErrorState title="Couldn’t load this report" message={res.message} />;
  }
  if (!res.data) notFound();
  const report = res.data;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Link
        href="/reports"
        className="inline-flex items-center gap-1 text-xs font-medium transition-colors hover:text-[var(--sb-text)]"
        style={{ color: "var(--sb-muted)" }}
      >
        <ChevronLeft className="h-3.5 w-3.5" />
        All reports
      </Link>
      <ReportShareBar slug={report.slug} token={report.shareToken} enabled={report.shareEnabled} />
      <SharedReportBody kind={report.kind} payload={report.payload} />
    </div>
  );
}
