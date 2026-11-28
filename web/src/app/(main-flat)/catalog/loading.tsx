import { Disc3 } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Skeleton, TableSkeleton } from "@/components/ui/Skeleton";

export default function CatalogLoading() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Catalog"
        subtitle="Loading artist and track analytics"
        icon={
          <div className="flex h-12 w-12 items-center justify-center rounded-lg sb-ring" style={{ background: "var(--sb-surface)" }}>
            <Disc3 className="h-6 w-6" style={{ color: "var(--sb-accent)" }} />
          </div>
        }
        actions={
          <>
            <Skeleton className="h-9 w-44 rounded-lg" />
            <Skeleton className="hidden h-9 w-28 rounded-lg sm:block" />
          </>
        }
      />
      <div className="sb-card flex flex-wrap gap-3 p-3">
        <Skeleton className="h-9 w-full max-w-[400px] rounded-xl" />
        <Skeleton className="h-9 w-full max-w-[400px] rounded-xl" />
      </div>
      <Skeleton className="h-16 w-72 rounded-lg" />
      <CatalogChartPairSkeleton />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {[0, 1].map((i) => <div key={i} className="min-w-0 space-y-3">
          <Skeleton className="h-7 w-40" />
          <TableSkeleton rows={5} cols={6} />
        </div>)}
      </div>
      <div className="space-y-3 border-t pt-3" style={{ borderColor: "var(--sb-border)" }}>
        <Skeleton className="h-16 w-full max-w-lg rounded-lg" />
        <CatalogChartPairSkeleton />
      </div>
      <TableSkeleton rows={3} cols={6} />
    </div>
  );
}

function CatalogChartPairSkeleton() {
  return <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
    {[0, 1].map((i) => <div key={i} className="sb-card lg:col-span-6 p-3 overflow-visible">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-2"><Skeleton className="h-3 w-32" /><Skeleton className="h-9 w-40" /></div>
        <Skeleton className="h-7 w-7 rounded-full" />
      </div>
      <Skeleton className="mt-2 h-[220px] w-full" />
    </div>)}
  </div>;
}
