import type { ReactNode } from "react";

import type { ImageValue } from "../data/values.ts";

/** The widths that the Runtime makes smaller copies in. */
const widths = [320, 640, 1280, 1920, 2560];

/** Shows a picture from Pakshi in the size that the screen needs. */
export function Image({
  image: { url, alt, width, height },
  sizes = "100vw",
  priority = false,
  className,
}: {
  image: ImageValue;
  sizes?: string;
  priority?: boolean;
  className?: string;
}): ReactNode {
  const smaller = widths
    .filter((copy) => copy < width)
    .map((copy) => `${inWidth(url, copy)} ${copy}w`);
  return (
    <img
      src={url}
      srcSet={smaller.length ? [...smaller, `${url} ${width}w`].join(", ") : undefined}
      sizes={smaller.length ? sizes : undefined}
      alt={alt}
      width={width}
      height={height}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding="async"
      className={className}
    />
  );
}

/** A private picture has a signature in its address already. */
const inWidth = (url: string, width: number) =>
  `${url}${url.includes("?") ? "&" : "?"}width=${width}`;
