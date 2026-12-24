import type { MediaSize, MediaView } from "@repo/media-contract/site";
import { defineSiteModule } from "pakshi";

export type { MediaSize, MediaVariant, MediaView } from "@repo/media-contract/site";

type Size = MediaSize | "original";

/** The visitor's request. With it, a browser asks before it loads a file again, and a player seeks. */
type Visitor = Pick<Request, "headers">;

interface Reading {
  /** Saves the file under its own name. Otherwise a browser shows a PDF, and plays audio and video. */
  readonly download?: boolean;
}

export function media() {
  return defineSiteModule({
    id: "media",
    runtime: "@pakshi/media-runtime",
    options: {},
    client: (connection) => {
      function open(
        access: "public" | "private",
        id: string,
        size: Size,
        visitor?: Visitor,
        { download }: Reading = {},
      ) {
        const url = new URL(
          `https://runtime/${access}/${encodeURIComponent(id)}/${encodeURIComponent(size)}`,
        );
        if (download) url.searchParams.set("download", "");
        const headers = new Headers();
        for (const name of ["If-None-Match", "If-Range", "Range"]) {
          const value = visitor?.headers.get(name);
          if (value) headers.set(name, value);
        }
        return connection.request(new Request(url, { headers }));
      }
      return {
        /** Leaves out what no published entry uses. */
        getMany: (ids: readonly string[]) =>
          connection.invoke<readonly MediaView[]>("getMany", ids),
        /** Answers `404` unless a published entry uses the file. An image has no `original` here. */
        read: (id: string, size: Size, visitor?: Visitor, reading?: Reading) =>
          open("public", id, size, visitor, reading),
        /** Describes files of fields with `private: true`. */
        getManyPrivate: (ids: readonly string[]) =>
          connection.invoke<readonly MediaView[]>("getManyPrivate", ids),
        /**
         * Hands out a private file to anyone who asks. Check first that this visitor may have it,
         * with an account or a purchase that the site has looked up itself.
         */
        readPrivate: (id: string, size: Size, visitor?: Visitor, reading?: Reading) =>
          open("private", id, size, visitor, reading),
      };
    },
  });
}
