export function playlistStatusForArchiveView(includeArchived: boolean): "active" | "archived" {
  return includeArchived ? "archived" : "active";
}
