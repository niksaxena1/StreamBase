import { FileWarning } from "lucide-react";

import { parseRevenueForecastReport, REVENUE_FORECAST_KIND } from "@/lib/reports/revenueForecast";

import { RevenueReportView } from "./RevenueReportView";

/** Renders a stored report by kind. Unknown kinds and bad payloads show a calm notice, not a crash. */
export function SharedReportBody({ kind, payload, eyebrow }: { kind: string; payload: unknown; eyebrow?: string }) {
  if (kind === REVENUE_FORECAST_KIND) {
    const report = parseRevenueForecastReport(payload);
    if (report) return <RevenueReportView report={report} eyebrow={eyebrow} />;
  }
  return (
    <div
      className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-2xl p-8 text-center"
      style={{ background: "var(--sb-card)", border: "1px solid var(--sb-border)" }}
    >
      <span className="rounded-full p-3" style={{ background: "var(--sb-row-hover)", color: "var(--sb-muted)" }}>
        <FileWarning className="h-5 w-5" />
      </span>
      <div>
        <h2 className="text-sm font-semibold" style={{ color: "var(--sb-text)" }}>
          This report can’t be shown
        </h2>
        <p className="mt-1 max-w-md text-xs" style={{ color: "var(--sb-muted)" }}>
          Its data is missing or in a format this page doesn’t read yet.
        </p>
      </div>
    </div>
  );
}
