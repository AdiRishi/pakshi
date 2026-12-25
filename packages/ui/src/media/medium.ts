/** A stored file, such as a photo of a product. */
export interface Medium {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly kind: "image" | "video" | "audio" | "document";
  /** What a picture shows, for people who don't see it. */
  readonly alt?: string;
}

export interface MediaPage {
  readonly items: Medium[];
  readonly hasMore: boolean;
}

/** Finds stored files. An empty text asks for the newest, and the first page is 0. */
export type SearchMedia = (
  text: string,
  options: { readonly signal: AbortSignal; readonly page: number },
) => Promise<MediaPage>;

/** Stores a file, and says how far it is, from 0 to 1. */
export type Upload = (
  file: File,
  options: { readonly signal: AbortSignal; readonly onProgress: (part: number) => void },
) => Promise<Medium>;
