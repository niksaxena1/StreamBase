import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SharedReportBody } from "@/components/reports/SharedReportBody";
import { getSharedReportByToken } from "@/lib/reports/sharedReports.server";

// Public by secret link (no login); always read fresh so turning sharing off takes effect at once.
export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ token: string }> };

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const { token } = await props.params;
  const report = await getSharedReportByToken(token);
  return {
    title: report?.title ?? "Shared report",
    robots: { index: false, follow: false, nocache: true },
    referrer: "no-referrer",
  };
}

export default async function SharedReportPage(props: PageProps) {
  const { token } = await props.params;
  const report = await getSharedReportByToken(token);
  if (!report) notFound();

  return (
    <div className="min-h-dvh" style={{ background: "var(--sb-bg)", color: "var(--sb-text)" }}>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[420px] opacity-60"
        style={{
          background:
            "radial-gradient(60% 100% at 50% 0%, color-mix(in srgb, var(--sb-accent) 14%, transparent), transparent 70%)",
        }}
      />
      <main id="main-content" className="relative mx-auto max-w-6xl px-4 pb-16 pt-10 sm:px-6 sm:pt-14">
        <SharedReportBody kind={report.kind} payload={report.payload} eyebrow="StreamBase · shared report" />
        <footer className="mt-12 text-center text-[11px]" style={{ color: "var(--sb-muted)" }}>
          Shared privately from StreamBase. Please don’t forward this link.
        </footer>
      </main>
    </div>
  );
}
