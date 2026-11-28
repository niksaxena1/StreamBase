"use client";

import dynamic from "next/dynamic";

import type { ComponentProps } from "react";
import { HomeHeroSkeleton } from "./HomeHeroSkeleton";

type Props = ComponentProps<typeof import("./InteractiveChartSection")["InteractiveChartSection"]>;

const InteractiveChartSectionLazy = dynamic(
  () =>
    import("./InteractiveChartSection").then((m) => m.InteractiveChartSection),
  {
    ssr: false,
    loading: () => <HomeHeroSkeleton />,
  },
);

export function LazyInteractiveChartSection(props: Props) {
  return <InteractiveChartSectionLazy {...props} />;
}

