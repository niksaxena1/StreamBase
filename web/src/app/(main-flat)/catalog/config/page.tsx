import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { loadCatalogConfigArtists } from "@/lib/catalog/loadCatalogConfig";

import { CatalogConfigPageClient } from "./CatalogConfigPageClient";
import { getRequestAppContext } from "@/lib/requestAppContext.server";
import { normalizeDatasetMode } from "@/lib/datasetMode";
import { catalogConfigAvailable } from "@/lib/catalog/configMode";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Catalog Config",
};

export default async function CatalogConfigPage() {
  const context = await getRequestAppContext();
  if (!context.user) redirect("/login");
  if (!context.isAdmin) redirect("/");
  if (!catalogConfigAvailable(normalizeDatasetMode(context.settings?.dataset_mode))) redirect("/catalog");
  const { artists, errorMessage } = await loadCatalogConfigArtists();

  return <CatalogConfigPageClient artists={artists} artistsError={errorMessage} />;
}
