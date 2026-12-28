import { StaffRefusal } from "@repo/staff-client";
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

/** Before somebody goes back to a list, so that it never shows what they have just deleted. */
export const refreshLists = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => queryKey[0] === "media.list",
    refetchType: "all",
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

/** What a field takes. The list leaves out everything else. */
export type Wanted = Pick<Question<"media.list">, "kind" | "types" | "maxBytes">;

/** Finds files of the library for somebody who puts one on a page. */
export function searchLibrary(
  wanted: Wanted,
  onFound: (media: readonly Medium[]) => void,
): SearchMedia {
  const cursors = new Map<string, string | null>();
  return async (text, { signal, page }) => {
    const search = text.trim() || null;
    const cursor = page === 0 ? null : (cursors.get(`${text} ${page}`) ?? null);
    const found = await api.call(
      "media.list",
      { ...wanted, search, show: "all", orderBy: "newest", limit: pageSize, cursor },
      { signal },
    );
    cursors.set(`${text} ${page + 1}`, found.nextCursor);
    onFound(found.items);
    return { items: found.items.map(shown), hasMore: found.nextCursor !== null };
  };
}

type Accepts = Answer<"media.open">["accepts"];

/** Sends a file, which goes away after a day if nothing uses it. */
const uploadAs =
  (acceptsOf: (file: File) => Accepts): Upload =>
  async (file, { signal, onProgress }) => {
    const stored = await api.upload(file, { accepts: acceptsOf(file), signal, onProgress });
    return { id: stored.id, name: stored.name, url: stored.url, kind: kindOf(stored) };
  };
const isImage = ({ type }: File) => type.startsWith("image/");

export const uploadFile = uploadAs((file) => ({ image: isImage(file), types: null, maxMb: null }));

/** For a file that takes the place of another one, which was stored as a picture or wasn't. */
export const uploadInPlaceOf = ({ medium, accepts }: Answer<"media.open">) =>
  uploadAs((file) => ({
    ...accepts,
    image: accepts.image || (medium.width > 0 && isImage(file)),
  }));

/** Puts an upload in the place of a file. Only the answer can be lost, and the server knows the same upload again. */
export async function replaceMedium(input: Question<"media.replace">) {
  try {
    await api.call("media.replace", input);
  } catch (error) {
    if (error instanceof StaffRefusal) throw error;
    await api.call("media.replace", input);
  }
}

/** The most files that one call takes. */
const inOneCall = 100;
/** Does something to files in as many calls as it takes. */
export async function inGroups(ids: readonly string[], send: (ids: string[]) => Promise<null>) {
  for (let at = 0; at < ids.length; at += inOneCall) await send(ids.slice(at, at + inOneCall));
}
