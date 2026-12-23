import type { MediaSize, MediaView } from "@pakshi/media";

export const photoPath = "/__pakshi/media/";

export interface Photo {
  src: string;
  alt: string;
  srcSet?: string;
  width?: number;
  height?: number;
}

export function publishedPhoto({ id, width, height, alt, variants }: MediaView, walkAlt?: string) {
  const url = (size: MediaSize) => `${photoPath}${id}/${size}`;
  return {
    src: url(variants.some(({ size }) => size === "large") ? "large" : "small"),
    srcSet: variants.map((variant) => `${url(variant.size)} ${variant.width}w`).join(", "),
    width,
    height,
    alt: walkAlt || alt,
  } satisfies Photo;
}
