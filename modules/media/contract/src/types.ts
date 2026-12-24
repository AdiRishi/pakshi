// Type aliases stay assignable to JSON, which interfaces are not.
export type MediaSize = "small" | "large";

export type MediaVariant = {
  readonly size: MediaSize;
  readonly width: number;
  readonly height: number;
  readonly type: "image/png" | "image/jpeg" | "image/webp";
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

export type MediaUpload = {
  readonly original: File;
  readonly small: File;
  readonly large?: File;
  readonly alt: string;
  readonly folder: string;
};
