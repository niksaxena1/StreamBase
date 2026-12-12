import { revalidateTag } from "next/cache";
import { cacheTagForKey } from "@/lib/supabase/cache";

export function invalidateCatalogConfigArtistsCache(): void {
  revalidateTag(cacheTagForKey("catalog-config-artists-artists"), { expire: 0 });
}
