import type { Label } from "@repo/fields/site";

// Type aliases stay assignable to JSON, which interfaces are not.
export type MediaSize = "small" | "large";

export type MediaVariant = {
  readonly size: MediaSize;
  readonly width: number;
  readonly height: number;
  readonly type: "image/webp";
};

export type MediaView = {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
  readonly variants: readonly MediaVariant[];
};

/** Small copies as data URLs, by image ID. */
export type PreviewImages = Readonly<
  Record<string, { readonly src: string; readonly alt: string }>
>;

export type MediaAsset = MediaView & {
  readonly name: string;
  readonly folder: string;
  readonly createdAt: number;
  readonly archived: boolean;
  readonly bytes: number;
  readonly type: string;
  readonly version: string;
};

export type MediaQuery = {
  readonly q?: string;
  /** An empty name finds the images outside any folder. */
  readonly folder?: string;
  readonly archived?: boolean;
  readonly cursor?: string;
};

export type MediaPage = {
  readonly items: readonly MediaAsset[];
  readonly nextCursor: string | null;
  readonly folders: readonly string[];
};

export type MediaUpdate = {
  readonly id: string;
  /** The version staff saw. Nothing changes if someone else has replaced it. */
  readonly version: string;
  readonly alt: string;
  readonly folder: string;
  readonly archived: boolean;
};

export type MediaUpdated =
  | { readonly status: "saved"; readonly image: MediaAsset }
  | { readonly status: "conflict" };

export type MediaDelete = Pick<MediaUpdate, "id" | "version">;

/** A place that needs an image, such as the draft of an entry. */
export type ImageUse = {
  /** What kind of thing it is, such as the name of its collection. */
  readonly label: Label;
  /** Empty if it has none. */
  readonly title: string;
  /** Studio's address for it. */
  readonly open: string;
};

export type MediaDeleted =
  | { readonly status: "deleted" | "missing" | "conflict" }
  /** Nothing was deleted. `by` names up to ten of the places that need the image. */
  | { readonly status: "used"; readonly by: readonly ImageUse[] };

export type MediaUpload = {
  /** A still JPEG, PNG or WebP image. */
  readonly original: File;
  readonly alt: string;
  readonly folder: string;
};

export type MediaUploaded =
  | { readonly status: "saved"; readonly image: MediaAsset }
  | {
      /** Nothing was stored. */
      readonly status: "refused";
      /**
       * `type` is not a still JPEG, PNG or WebP image. `heic` is a photo in the format that
       * iPhones use, which staff can export as a JPEG. `size` is over 8 MiB. `pixels` is over
       * 24 million pixels or 12,000 on one side. `unreadable` is damaged. `quota` means the
       * account's Cloudflare Images plan allows no more copies this month.
       */
      readonly reason: "type" | "heic" | "size" | "pixels" | "unreadable" | "quota";
    };
