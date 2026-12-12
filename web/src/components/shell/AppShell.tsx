import { ReactNode } from "react";
import Link from "@/components/shell/RouteLink";

import { LogoMark } from "@/components/LogoMark";
import { SideRailWithBadge } from "@/components/shell/SideRailWithBadge";
import { MobileNavWithBadge } from "@/components/shell/MobileNavWithBadge";
import { Breadcrumbs } from "@/components/shell/Breadcrumbs";
import { SearchBar } from "@/components/shell/SearchBar";
import { IngestionStatusBanner } from "@/components/health/IngestionStatusBanner";
import { UserMenu } from "@/components/shell/UserMenu";
import { GlobalMetricToggle } from "@/components/shell/GlobalMetricToggle";
import { RollbackButtonWrapper } from "@/components/shell/RollbackButtonWrapper";
import { LazyAIWidget } from "@/components/sai/LazyAIWidget";
import { CompetitorModeButton } from "@/components/shell/CompetitorModeButton";
import { CompetitorTitleEffect } from "@/components/shell/CompetitorTitleEffect";
import { AppFooter } from "@/components/shell/AppFooter";
import { isPlaylistWatchOnlyAccess, type AppAccess } from "@/lib/appAccess";
import { CompetitorAccentStyle } from "@/components/shell/CompetitorAccentStyle";
import { BrandLink } from "@/components/shell/BrandLink";
import { APP_SHORT_NAME } from "@/lib/pageTitle";
import { PerformanceMonitor } from "@/components/performance/PerformanceMonitor";
import { searchUniverseKey } from "@/components/shell/searchBarFormat";
import { ShellScrollState } from "@/components/shell/ShellScrollState";
import { UniverseSync } from "@/components/shell/UniverseSync";
import { MutationRefresh } from "@/components/shell/MutationRefresh";
import { AppHeaderBar } from "@/components/shell/AppHeaderBar";

type MainSurface = "glass" | "plain";

type CompetitorLabelProp = {
  label_key: string;
  display_name: string;
  image_url: string | null;
  accent_hex: string | null;
};

export function AppShell(props: {
  children: ReactNode;
  mainSurface?: MainSurface;
  datasetMode?: "own" | "competitor";
  appAccess?: AppAccess;
  /** Admin-only nav items (Library) are hidden unless this is true. */
  isAdmin?: boolean;
  userEmail?: string | null;
  suppressDatasetModeChrome?: boolean;
  competitorLabels?: CompetitorLabelProp[];
  competitorLabelKey?: string | null;
  competitorAccentHex?: string | null;
  competitorDisplayName?: string | null;
}) {
  const mainSurface = props.mainSurface ?? "glass";
  const datasetMode = props.datasetMode ?? "own";
  const appAccess = props.appAccess;
  const playlistWatchOnly = appAccess ? isPlaylistWatchOnlyAccess(appAccess) : false;
  const showCompetitorSwitcher = Boolean(appAccess?.competitor) && !playlistWatchOnly;
  const navDatasetMode = props.suppressDatasetModeChrome ? "own" : datasetMode;
  const homeHref = playlistWatchOnly ? "/playlist-watch" : "/";
  return (
    <>
      <PerformanceMonitor />
      <ShellScrollState />
      <MutationRefresh />
      <UniverseSync datasetMode={datasetMode} competitorLabelKey={props.competitorLabelKey} />
      <CompetitorAccentStyle accentHex={props.competitorAccentHex ?? null} />
      <CompetitorTitleEffect
        datasetMode={datasetMode}
        competitorDisplayName={props.competitorDisplayName ?? null}
      />

      <MobileNavWithBadge datasetMode={navDatasetMode} appAccess={appAccess} isAdmin={props.isAdmin === true} />
      {playlistWatchOnly ? null : <LazyAIWidget />}

      <div className="sb-app-shell min-h-dvh overflow-x-clip" data-mode={datasetMode}>
        <div
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
          style={{ contain: "strict" }}
        >
          <div className="absolute -left-24 -top-24">
            <div
              className="sb-accent-glow h-[420px] w-[420px] opacity-45"
              style={{ animationDelay: "0s" }}
            />
          </div>
          <div className="absolute -right-40 top-24">
            <div
              className="sb-accent-glow h-[460px] w-[460px] opacity-35"
              style={{ animationDelay: "-5s", animationDuration: "25s" }}
            />
          </div>
        </div>

        <div className="mx-auto flex w-full max-w-[1600px] gap-3 px-3 py-3 pb-[calc(72px+env(safe-area-inset-bottom,0px)+24px)] sm:pb-3">
          <SideRailWithBadge datasetMode={navDatasetMode} appAccess={appAccess} isAdmin={props.isAdmin === true} />

          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {/* Floating glass toolbar with the search set into it (sticky except on pages with their own sticky filter bar). */}
            <AppHeaderBar>
              <div className="flex items-center justify-between gap-2 sm:gap-4">
                <div className="flex min-w-0 shrink items-center gap-3 pl-2">
                  <Link href={homeHref} className="shrink-0 transition-opacity hover:opacity-80" suppressHydrationWarning>
                    <LogoMark />
                  </Link>
                  <div className="flex min-w-0 items-center gap-2">
                    <BrandLink href={homeHref} label={APP_SHORT_NAME} />
                    <Breadcrumbs />
                  </div>
                </div>

                {playlistWatchOnly ? null : (
                  <div className="sb-glass-search min-w-0 flex-1 sm:w-64 sm:flex-initial lg:w-80 xl:w-96">
                    <SearchBar key={searchUniverseKey(datasetMode, props.competitorLabelKey)} datasetMode={datasetMode} />
                  </div>
                )}

                <div className="flex shrink-0 items-center gap-1">
                  {playlistWatchOnly ? null : (
                    <>
                      {showCompetitorSwitcher ? (
                        <CompetitorModeButton
                          datasetMode={datasetMode}
                          labels={props.competitorLabels ?? []}
                          activeLabelKey={props.competitorLabelKey ?? null}
                        />
                      ) : null}
                      <RollbackButtonWrapper />
                      <GlobalMetricToggle />
                    </>
                  )}
                  <UserMenu appAccess={appAccess} userEmail={props.userEmail} />
                </div>
              </div>
            </AppHeaderBar>

            <main
              id="main-content"
              className={(mainSurface === "glass" ? "sb-glass-solid " : "") + "sb-route-surface flex-1 px-3 py-3"}
            >
              <IngestionStatusBanner />
              {props.children}
            </main>

            <AppFooter />
          </div>
        </div>
      </div>
    </>
  );
}


