import type { Medium as ShownMedium, SearchMedia, Upload } from "@repo/ui";
import type { QueryClient } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";

export type Medium = Answer<"media.list">["items"][number];

export const mediaQuery = (input: Question<"media.list">) => ask("media.list", input);
export const mediumQuery = (id: string) => ({ ...ask("media.open", { id }), staleTime: 0 });

export const refreshMedia = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => ["media.list", "media.open"].some((one) => one === queryKey[0]),
  });

function kindOf({ type }: { readonly type: string }): ShownMedium["kind"] {
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  return type.startsWith("audio/") ? "audio" : "document";
}

/** A picture in the size that a small tile needs. */
export const shown = (medium: Pick<Medium, "id" | "name" | "url" | "type" | "width">) => {
  const kind = kindOf(medium);
  return {
    id: medium.id,
    name: medium.name,
    kind,
    url: kind === "image" && medium.width > 640 ? `${medium.url}?width=640` : medium.url,
  };
};

const pageSize = 40;

/** Finds files of the library for somebody who puts one on a page. `fits` leaves others out. */
export function searchLibrary(
  kind: Question<"media.list">["kind"],
  onFound: (media: readonly Medium[]) => void,
  fits: (medium: Medium) => boolean = () => true,
): SearchMedia {
  const cursors = new Map<string, string | null>();
  return async (text, { signal, page }) => {
    const search = text.trim() || null;
    const cursor = page === 0 ? null : (cursors.get(`${text} ${page}`) ?? null);
    const found = await api.call(
      "media.list",
      { search, kind, show: "all", orderBy: "newest", limit: pageSize, cursor },
      { signal },
    );
    cursors.set(`${text} ${page + 1}`, found.nextCursor);
    const items = found.items.filter(fits);
    onFound(items);
    return { items: items.map(shown), hasMore: found.nextCursor !== null };
  };
}

/** Sends a file, which goes away after a day if nothing uses it. */
export const uploadFile: Upload = async (file, { signal, onProgress }) => {
  const stored = await api.upload(file, {
    accepts: { image: file.type.startsWith("image/"), types: null, maxMb: null },
    signal,
    onProgress,
  });
  return { id: stored.id, name: stored.name, url: stored.url, kind: kindOf(stored) };
};
