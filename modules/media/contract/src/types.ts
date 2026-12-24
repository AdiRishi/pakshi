import type { Label } from "@repo/fields/site";

// Type aliases stay assignable to JSON, which interfaces are not.
export type MediaSize = "small" | "large";

export type MediaVariant = {
  readonly size: MediaSize;
  readonly width: number;
  readonly height: number;
  readonly type: "image/webp";
};

/** An image has a width, a height and its copies. Any other file has none of them. */
export type MediaView = {
  readonly id: string;
  readonly name: string;
  /** Such as `application/pdf`. */
  readonly type: string;
  readonly bytes: number;
  readonly width?: number;
  readonly height?: number;
  readonly alt: string;
  readonly variants: readonly MediaVariant[];
};

/** Small copies as data URLs, by image ID. */
export type PreviewImages = Readonly<
  Record<string, { readonly src: string; readonly alt: string }>
>;

export type MediaAsset = MediaView & {
  /** Only the site's own code can hand it out, whatever uses it. */
  readonly private: boolean;
  readonly folder: string;
  readonly createdAt: number;
  readonly archived: boolean;
  readonly version: string;
};

export type MediaQuery = {
  readonly q?: string;
  /** An empty name finds the files outside any folder. */
  readonly folder?: string;
  /** Types as in HTML, such as `application/pdf` or `audio/*`. */
  readonly accept?: readonly string[];
  readonly private?: boolean;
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
  | { readonly status: "saved"; readonly file: MediaAsset }
  | { readonly status: "conflict" };

export type MediaDelete = Pick<MediaUpdate, "id" | "version">;

/** A place that needs an image, such as the draft of an entry. */
export type MediaUse = {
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
  | { readonly status: "used"; readonly by: readonly MediaUse[] };

export type MediaUpload = {
  readonly name: string;
  /** What the browser says, or empty. The Runtime recognises an image by its contents. */
  readonly type: string;
  readonly bytes: number;
  readonly alt: string;
  readonly folder: string;
  readonly private: boolean;
};

type MediaRefused = {
  /** Nothing is kept. */
  readonly status: "refused";
  /**
   * `type` is a picture that is not a still JPEG, PNG or WebP image. `heic` is a photo in the
   * format that iPhones use, which staff can export as a JPEG. `size` is an image over 8 MiB, or a
   * file over 78 GiB. `pixels` is over 24 million pixels or 12,000 on one side. `unreadable` is a
   * damaged image. `quota` means the account's Cloudflare Images plan allows no more copies this
   * month.
   */
  readonly reason: "type" | "heic" | "size" | "pixels" | "unreadable" | "quota";
};

/** Send the file in parts of `partBytes`, and the rest in the last one. */
export type MediaStarted =
  | { readonly status: "started"; readonly id: string; readonly partBytes: number }
  | MediaRefused;

/** The tag of every part, in order. */
export type MediaFinish = { readonly id: string; readonly parts: readonly string[] };

export type MediaUploaded = { readonly status: "saved"; readonly file: MediaAsset } | MediaRefused;
