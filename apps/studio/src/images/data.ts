import type { MediaAsset, MediaPage, MediaSize } from "@pakshi/staff";
import { imageTypes } from "@repo/fields/site";
import {
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  type QueryClient,
} from "@tanstack/react-query";

import { api } from "../api.ts";

const listKey = ["images", "list"] as const;

/** Null means the image doesn't exist, which includes values that were never an image's ID. */
export const imageQuery = (id: string) =>
  queryOptions({
    queryKey: ["images", "image", id],
    queryFn: () => api.media("get", { id }),
  });

export const imageUrl = (id: string, size: MediaSize | "original") =>
  api.moduleUrl("media", "file", { id, size });

export const downloadUrl = (id: string) =>
  api.moduleUrl("media", "file", { id, size: "original", download: "" });

export const isImage = ({ variants }: Pick<MediaAsset, "variants">) => variants.length > 0;

/** What staff can narrow the library down to. */
export const kinds = {
  images: { accept: imageTypes },
  pdf: { accept: ["application/pdf"] },
  audio: { accept: ["audio/*"] },
  video: { accept: ["video/*"] },
  private: { private: true },
} as const satisfies Readonly<Record<string, Pick<ImageFilter, "accept" | "private">>>;
export type Kind = keyof typeof kinds;

export interface ImageFilter {
  q?: string | undefined;
  /** An empty string finds the images outside any folder. */
  folder?: string | undefined;
  archived?: boolean | undefined;
  /** Types as in HTML, such as `audio/*`. */
  accept?: readonly string[] | undefined;
  private?: boolean | undefined;
}

export function useImages({ q, folder, archived, accept, private: isPrivate }: ImageFilter) {
  return useInfiniteQuery({
    queryKey: [...listKey, { q, folder, archived, accept, isPrivate }],
    queryFn: ({ pageParam }) =>
      api.media("list", {
        ...(q && { q }),
        ...(folder !== undefined && { folder }),
        ...(archived && { archived }),
        ...(accept && { accept }),
        ...(isPrivate !== undefined && { private: isPrivate }),
        ...(pageParam && { cursor: pageParam }),
      }),
    initialPageParam: "",
    getNextPageParam: (page: MediaPage) => page.nextCursor,
    placeholderData: keepPreviousData,
  });
}

export type Images = ReturnType<typeof useImages>;

export function refreshImages(client: QueryClient) {
  return client.invalidateQueries({ queryKey: listKey });
}

export function forgetImage(client: QueryClient, id: string) {
  client.removeQueries({ queryKey: imageQuery(id).queryKey });
}

export function rememberImage(client: QueryClient, asset: MediaAsset) {
  client.setQueryData(imageQuery(asset.id).queryKey, asset);
}
