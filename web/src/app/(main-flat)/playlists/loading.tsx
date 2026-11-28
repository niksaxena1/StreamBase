import { ListMusic } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Skeleton, TableSkeleton } from "@/components/ui/Skeleton";

export default function PlaylistsLoading() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Playlists"
        subtitle="Loading playlist movement and track history"
        icon={
          <div className="flex h-12 w-12 items-center justify-center rounded-lg sb-ring" style={{ background: "var(--sb-surface)" }}>
            <ListMusic className="h-6 w-6" style={{ color: "var(--sb-accent)" }} />
          </div>
        }
        actions={
          <>
            <Skeleton className="h-9 w-48 rounded-lg" />
            <Skeleton className="hidden h-9 w-32 rounded-lg sm:block" />
          </>
        }
      />
      <Skeleton className="h-9 w-full max-w-md rounded-lg" />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {[0, 1].map((card) => (
          <div key={card} className="sb-card p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-2">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-9 w-40" />
              </div>
              <Skeleton className="h-7 w-16 rounded-full" />
            </div>
            <Skeleton className="mt-2 h-[220px] w-full rounded-lg" />
          </div>
        ))}
      </div>
      <TableSkeleton rows={5} cols={6} />
    </div>
  );
}
