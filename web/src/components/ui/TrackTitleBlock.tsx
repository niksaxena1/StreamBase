import type { ReactNode } from "react";

import Link from "@/components/shell/RouteLink";
import { ArtistLinks } from "@/components/ui/ArtistLinks";
import { CopyableIsrc } from "@/components/ui/CopyableIsrc";

/**
 * Track identity for table rows: title on the first line, then artists and a quiet, copyable ISRC.
 * The full "Artist – Title (ISRC)" label stays in the tooltip, so nothing is repeated on screen.
 */
export function TrackTitleBlock({
  isrc,
  name,
  artistNames,
  artistIds,
  fallbackArtist,
  href,
  badge,
  isrcClassName = "",
}: {
  isrc: string;
  name: string | null | undefined;
  artistNames?: string[] | null;
  artistIds?: string[] | null;
  /** Plain text shown when the row has no artist list of its own. */
  fallbackArtist?: string;
  href: string;
  badge?: ReactNode;
  /** Responsive hiding, e.g. "sm:hidden" when the table already has an ISRC column. */
  isrcClassName?: string;
}) {
  const artists = (artistNames ?? []).filter(Boolean);
  const title = name?.trim() || null;
  const artistText = artists.join(", ") || fallbackArtist || "Unknown artist";

  return (
    <div className="min-w-0 max-w-[28rem]">
      <div className="flex min-w-0 items-center gap-1.5">
        <Link
          href={href}
          className="block min-w-0 truncate font-medium transition-colors sb-link-hover"
          title={`${artistText} – ${title ?? "Untitled track"} (${isrc})`}
        >
          {title ?? "Untitled track"}
        </Link>
        {badge}
      </div>
      <div className="mt-0.5 flex min-w-0 items-baseline gap-2 text-xs" style={{ color: "var(--sb-muted)" }}>
        <div className="min-w-0 truncate">
          {artists.length ? (
            <ArtistLinks artistNames={artistNames} artistIds={artistIds ?? undefined} className="inline" />
          ) : (
            artistText
          )}
        </div>
        <CopyableIsrc isrc={isrc} className={`shrink-0 font-mono text-[10px] opacity-50 ${isrcClassName}`} />
      </div>
    </div>
  );
}
