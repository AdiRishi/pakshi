import type { MediaApi, MediaSize } from "@repo/media-contract/site";

export type {
  MediaApi as MediaBinding,
  MediaConfig,
  MediaSize,
  MediaVariant,
  MediaView,
} from "@repo/media-contract/site";

export function media() {
  return {
    id: "media" as const,
    client(binding: MediaApi) {
      return {
        getMany(ids: readonly string[]) {
          return binding.mediaGetMany(ids);
        },
        read(id: string, size: MediaSize) {
          return binding.mediaRead(id, size);
        },
      };
    },
  };
}
