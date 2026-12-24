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
      read: (id: string, size: MediaSize) =>
        connection.request(new Request("https://runtime/" + encodeURIComponent(id) + "/" + size)),
    }),
  });
}
