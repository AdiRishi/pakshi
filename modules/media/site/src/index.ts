import type { MediaSize, MediaView } from "@repo/media-contract/site";
import type { Connection } from "pakshi";

export type { MediaConfig, MediaSize, MediaVariant, MediaView } from "@repo/media-contract/site";

export function media() {
  return {
    id: "media" as const,
    client(connection: Connection) {
      return {
        getMany(ids: readonly string[]) {
          return connection.invoke<readonly MediaView[]>("getMany", ids);
        },
        read(id: string, size: MediaSize) {
          const path = encodeURIComponent(id) + "/" + size;
          return connection.request(new Request("https://runtime/" + path));
        },
      };
    },
  };
}
