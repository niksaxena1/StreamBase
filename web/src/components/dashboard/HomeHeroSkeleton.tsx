import { ChartSkeleton, StatCardSkeleton } from "@/components/ui/Skeleton";

export function HomeHeroSkeleton() {
  return <>
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <StatCardSkeleton />
      <StatCardSkeleton />
    </div>
    <ChartSkeleton height={220} />
  </>;
}
