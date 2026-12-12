import { loadCatalogConfigTracks } from "@/lib/catalog/loadCatalogConfig";
import { apiJsonErr, apiJsonOk, requireAdmin } from "@/lib/api/server";
import { supabaseServer } from "@/lib/supabase/server";
import { getRequestAppContext } from "@/lib/requestAppContext.server";
import { normalizeDatasetMode } from "@/lib/datasetMode";
import { NextResponse } from "next/server";
import { catalogConfigAvailable } from "@/lib/catalog/configMode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const sb = await supabaseServer();
  const auth = await requireAdmin(sb);
  if (!auth.ok) return auth.response;
  const context = await getRequestAppContext();
  if (!catalogConfigAvailable(normalizeDatasetMode(context.settings?.dataset_mode))) {
    return NextResponse.json({ error: "Catalog config is only available in Own Catalog mode" }, { status: 409 });
  }

  try {
    const { tracks, errorMessage } = await loadCatalogConfigTracks();
    if (errorMessage) return apiJsonErr(errorMessage, 500);
    return apiJsonOk({ tracks });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return apiJsonErr(msg, 500);
  }
}
