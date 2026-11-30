import { ExternalLink } from "lucide-react";

import { spotifyUserUrl } from "@/lib/playlistWatch/spotifyUserUrl";

export function ownerNameMatchesId(name: string | null | undefined, spotifyId: string | null): boolean {
  return Boolean(name && spotifyId && name.trim().toLowerCase() === spotifyId.toLowerCase());
}

/** Keep the owner panel and Spotify destinations available without repeating an id as a name. */
export function OwnerIdentity({ name, spotifyId, fallbackId, onSelect }: {
  name: string | null;
  spotifyId: string | null;
  fallbackId: string;
  onSelect: (id: string) => void;
}) {
  const duplicate = ownerNameMatchesId(name, spotifyId);
  return (
    <>
      {spotifyId ? (
        <button
          type="button"
          className="min-w-0 truncate hover:underline"
          title="Show other tracked playlists from this owner"
          data-row-action
          onClick={() => onSelect(spotifyId)}
        >
          {name ?? "Unknown owner"}
        </button>
      ) : <span className="truncate">{name ?? "Unknown owner"}</span>}
      {!duplicate ? <span className="opacity-40">-</span> : null}
      {spotifyId ? (
        <a
          href={spotifyUserUrl(spotifyId) ?? undefined}
          target="_blank"
          rel="noreferrer"
          title="Open Spotify user"
          aria-label={duplicate ? "Open Spotify user" : undefined}
          data-row-action
          className="shrink-0 font-mono hover:underline"
        >
          {duplicate ? <ExternalLink className="h-3 w-3" aria-hidden /> : spotifyId}
        </a>
      ) : <span className="truncate">{fallbackId}</span>}
    </>
  );
}
