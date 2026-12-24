import type { MediaSize, MediaView } from "@repo/media-contract/site";
import { defineSiteModule } from "pakshi";

export type { MediaSize, MediaVariant, MediaView } from "@repo/media-contract/site";

export function media() {
  return defineSiteModule({
    id: "media",
    runtime: "@pakshi/media-runtime",
    options: {},
    client: (connection) => ({
      getMany: (ids: readonly string[]) => connection.invoke<readonly MediaView[]>("getMany", ids),
      /**
       * Pass the visitor's request, so a browser that already has the image does not load it
       * again.
       */
      read: (id: string, size: MediaSize, visitor?: Pick<Request, "headers">) => {
        const known = visitor?.headers.get("If-None-Match");
        return connection.request(
          new Request(`https://runtime/${encodeURIComponent(id)}/${size}`, {
            headers: known ? { "If-None-Match": known } : {},
          }),
        );
      },
    }),
  });
}
