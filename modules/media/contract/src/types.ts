export interface MediaConfig {
  readonly id: "media";
}

export type MediaSize = "small" | "large";

export interface MediaVariant {
  readonly size: MediaSize;
  readonly width: number;
  readonly height: number;
  readonly type: string;
}

export interface MediaView {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
  readonly variants: readonly MediaVariant[];
}

export interface MediaAsset extends MediaView {
  readonly name: string;
  readonly folder: string;
  readonly createdAt: number;
  readonly archived: boolean;
  readonly bytes: number;
  readonly type: string;
  readonly version: string;
}

export interface MediaQuery {
  readonly q?: string;
  readonly folder?: string;
  readonly archived?: boolean;
  readonly cursor?: string;
}

export interface MediaPage {
  readonly items: readonly MediaAsset[];
  readonly nextCursor: string | null;
  readonly folders: readonly string[];
}

export interface MediaUpdate {
  readonly version: string;
  readonly alt: string;
  readonly folder: string;
  readonly archived: boolean;
}

export interface MediaUpload {
  readonly original: File;
  readonly small: File;
  readonly large?: File;
  readonly alt: string;
  readonly folder: string;
}

export interface MediaApi {
  mediaGetMany(ids: readonly string[]): Promise<readonly MediaView[]>;
  mediaRead(id: string, size: MediaSize): Promise<Response>;
}
