import { Suspense } from "react";
import Link from "@/components/shell/RouteLink";
import type { Metadata } from "next";

import { formatDateISO, formatDisplayDateTimeUtc } from "@/lib/format";
import { dataDateFromRunDate } from "@/lib/sotDates";
import { loadHealthPageShell } from "@/lib/health/loadHealthPageShell";

import { GlassTable, TableRow, TableCell, EmptyState } from "@/components/ui/GlassTable";
import { RefreshButton } from "@/components/health/RefreshButton";
import { WarningHistoryChart } from "@/components/health/WarningHistoryChart";
import { PageHeader } from "@/components/shell/PageHeader";
import { Alert } from "@/components/ui/Alert";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { PreviewableArtwork } from "@/components/ui/PreviewableArtwork";

import { WarningsSection } from "@/components/health/WarningsSection";
import { MissingCatalogSection } from "@/components/health/MissingCatalogSection";
import { SpotifyAvailabilitySection } from "@/components/health/SpotifyAvailabilitySection";
import { SpotifyMarketsSection } from "@/components/health/SpotifyMarketsSection";
import { TerritoryScanAlert } from "@/components/health/TerritoryScanAlert";
import { CompetitorHealthSection } from "./CompetitorHealthSection";
import { EventsSection } from "@/components/health/EventsSection";
import { PipelineTodayCard, SourceQualityCard } from "@/components/health/PipelineTodayCard";
import { ChartSkeleton, Skeleton, StatCardSkeleton, TableSkeleton } from "@/components/ui/Skeleton";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Health",
};

type HealthPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function WarningSkeleton() {
  return <TableSkeleton rows={3} cols={5} />;
}

function MissingSkeleton() {
  return <TableSkeleton rows={2} cols={4} />;
}

function CompetitorHealthSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <StatCardSkeleton key={i} />
        ))}
      </div>
      <ChartSkeleton height={220} />
    </div>
  );
}

export default async function HealthPage({ searchParams }: HealthPageProps) {
  const sp = (await searchParams) ?? {};
  const getFirst = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const dateFilter = getFirst(sp.date);
  const pageParam = Math.max(1, parseInt(getFirst(sp.page) ?? "1", 10) || 1);
  const viewParamRaw = getFirst(sp.view);
  const warningView =
    viewParamRaw === "resolved" || viewParamRaw === "all" ? viewParamRaw : "active";

  const shell = await loadHealthPageShell({ dateFilter: dateFilter ?? null });

  if (shell.mode === "competitor") {
    return (
      <Suspense fallback={<CompetitorHealthSkeleton />}>
        <CompetitorHealthSection searchParams={sp} />
      </Suspense>
    );
  }

  const { playlistMeta } = shell;

  return (
    <div className="space-y-4">
      <PageHeader
        title="System Health"
        subtitle={
          shell.latestRunDate
            ? `Recent ingestion runs and anomaly warnings. Last ingested: ${formatDateISO(dataDateFromRunDate(shell.latestRunDate))}`
            : "Recent ingestion runs and anomaly warnings."
        }
        actions={<RefreshButton runDate={shell.selectedRunDate ?? undefined} />}
      />

      {(shell.runsError || shell.exportsError) && (
        <Alert variant="error" title="Query error">
          {shell.runsError ?? shell.exportsError ?? "unknown error"}
        </Alert>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Suspense fallback={<Skeleton className="h-72 w-full rounded-2xl" />}>
          <PipelineTodayCard />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-40 w-full rounded-2xl" />}>
          <SourceQualityCard />
        </Suspense>
      </div>

      <Suspense fallback={null}>
        <TerritoryScanAlert />
      </Suspense>

      <Suspense fallback={<WarningSkeleton />}>
        <WarningsSection
          runDate={shell.selectedRunDate}
          dataDate={shell.selectedDataDate}
          playlistMeta={playlistMeta}
          page={pageParam}
          dateParam={dateFilter ?? null}
          view={warningView}
        />
      </Suspense>

      <WarningHistoryChart />

      <EventsSection mode="own" />

      <Suspense fallback={<MissingSkeleton />}>
        <SpotifyAvailabilitySection />
      </Suspense>

      <Suspense fallback={<MissingSkeleton />}>
        <SpotifyMarketsSection />
      </Suspense>

      <Suspense fallback={<MissingSkeleton />}>
        <MissingCatalogSection runDate={shell.selectedRunDate} dataDate={shell.selectedDataDate} />
      </Suspense>

      <CollapsibleSection title="Ingestion Runs (30d)" storageKey="sb:health:details:ingestion_runs">
        <GlassTable headers={["Run Date", "Status", "Logs"]} maxBodyHeightClassName="max-h-[260px]">
          {shell.runs.map((r) => (
            <TableRow key={r.run_date as string}>
              <TableCell mono>{formatDateISO(dataDateFromRunDate(r.run_date as string))}</TableCell>
              <TableCell>
                <span
                  className={[
                    "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
                    r.status === "success"
                      ? "bg-lime-500/20 text-lime-700 dark:bg-lime-500/30 dark:text-lime-300"
                      : "bg-red-500/20 text-red-700 dark:bg-red-500/30 dark:text-red-300",
                  ].join(" ")}
                >
                  {r.status as string}
                </span>
              </TableCell>
              <TableCell>
                {r.logs_url ? (
                  <a className="underline" href={r.logs_url as string} target="_blank" rel="noreferrer">
                    open
                  </a>
                ) : (
                  "—"
                )}
              </TableCell>
            </TableRow>
          ))}
          {!shell.runs.length && <EmptyState colSpan={3} message="No ingestion runs yet." />}
        </GlassTable>
      </CollapsibleSection>

      <CollapsibleSection title="Ingestion Thresholds" storageKey="sb:health:details:ingestion_thresholds">
        {shell.healthConfigRows.length > 0 ? (
          <GlassTable headers={["Key", { label: "Value", align: "right" as const }, "Description"]}>
            {shell.healthConfigRows.map((r) => (
              <TableRow key={r.key as string}>
                <TableCell mono className="text-xs">
                  {r.key as string}
                </TableCell>
                <TableCell numeric mono className="text-xs">
                  {r.value_numeric != null
                    ? (r.value_numeric as number) < 1 && (r.value_numeric as number) > 0
                      ? `${((r.value_numeric as number) * 100).toFixed(0)}%`
                      : String(r.value_numeric)
                    : "—"}
                </TableCell>
                <TableCell className="text-xs opacity-70">{r.description as string}</TableCell>
              </TableRow>
            ))}
          </GlassTable>
        ) : (
          <p className="text-xs opacity-50 px-4 py-3">
            No threshold config found. Run the{" "}
            <code className="font-mono">add_health_config_table</code> migration to enable this section.
          </p>
        )}
      </CollapsibleSection>

      <CollapsibleSection
        title={
          <>
            Raw Exports{" "}
            {shell.selectedDataDate ? (
              <span className="text-[10px] font-normal normal-case tracking-normal opacity-40">
                ({shell.selectedDataDate})
              </span>
            ) : null}
          </>
        }
        storageKey="sb:health:details:raw_exports"
      >
        <GlassTable
          headers={[
            { label: "Playlist" },
            { label: "Rows", align: "right" as const },
            { label: "Exported", align: "right" as const },
            { label: "Download" },
          ]}
        >
          {shell.exportsForLatest.map((r) => (
            <TableRow key={r.playlist_key as string}>
              <TableCell mono className="text-xs">
                {(() => {
                  const key = String(r.playlist_key ?? "").trim();
                  const meta = playlistMeta[key] ?? null;
                  const name = meta?.name ?? key;
                  const imgUrl = meta?.imageUrl ?? null;

                  return (
                    <div className="flex items-center gap-2 min-w-0">
                      {imgUrl ? (
                        <PreviewableArtwork
                          src={imgUrl}
                          alt=""
                          width={32}
                          height={32}
                          className="h-8 w-8 rounded object-cover sb-ring flex-shrink-0"
                          label={name}
                        />
                      ) : (
                        <div className="h-8 w-8 rounded sb-ring bg-white/60 flex-shrink-0" />
                      )}
                      <div className="min-w-0">
                        <Link
                          href={`/playlists?playlist_key=${encodeURIComponent(key)}`}
                          className="font-medium hover:underline block truncate"
                          style={{ color: "var(--sb-text)" }}
                          title={name}
                        >
                          {name}
                        </Link>
                        <div className="text-[10px] opacity-60 truncate" title={key}>
                          {key}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </TableCell>
              <TableCell numeric>{(r.rows_count as number) ?? null}</TableCell>
              <TableCell numeric mono className="text-xs">
                {r.exported_at ? formatDisplayDateTimeUtc(r.exported_at as string) : null}
              </TableCell>
              <TableCell>
                {r.storage_bucket && r.object_key ? (
                  <a
                    className="underline"
                    href={`/exports?bucket=${encodeURIComponent(r.storage_bucket as string)}&key=${encodeURIComponent(r.object_key as string)}`}
                  >
                    csv
                  </a>
                ) : null}
              </TableCell>
            </TableRow>
          ))}
          {!shell.exportsForLatest.length && (
            <EmptyState colSpan={4} message="No raw exports found for this run." />
          )}
        </GlassTable>
      </CollapsibleSection>
    </div>
  );
}
