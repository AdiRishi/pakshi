import { imageWidths } from "@repo/definition/wire";
import type { ImageValue } from "@repo/module/site";
import type { CSSProperties, ReactNode } from "react";

/** Shows a picture from Pakshi in the size that the screen needs. */
export function Image({
  image: { url, alt, width, height, focus },
  style,
  sizes = "100vw",
  priority = false,
  className,
}: {
  /** `focus` can be left out for a picture that doesn't come from Pakshi. */
  image: Omit<ImageValue, "focus"> & Partial<Pick<ImageValue, "focus">>;
  style?: CSSProperties;
  sizes?: string;
  priority?: boolean;
  className?: string;
}): ReactNode {
  const smaller = imageWidths
    .filter((copy) => copy < width)
    .map((copy) => `${inWidth(url, copy)} ${copy}w`);
  const isMoved = focus && (focus.x !== 0.5 || focus.y !== 0.5);
  const picture = (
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
      {...(isMoved && { "data-pakshi-focus": "" })}
      style={isMoved ? { ...pointAt(`${focus.x * 100}% ${focus.y * 100}%`), ...style } : style}
    />
  );
  return isMoved ? (
    <>
      <style href="pakshi-focus" precedence="low">
        {inView}
      </style>
      {picture}
    </>
  ) : (
    picture
  );
}

interface Kept extends CSSProperties {
  readonly "--pakshi-focus": string;
}
const pointAt = (position: string): Kept => ({ "--pakshi-focus": position });
/**
 * Where `object-fit: cover` cuts the picture, the point that staff chose stays in view. An inline
 * style would win against the site's own classes. This rule loses against all of them, and with
 * Tailwind it stands in the layer below the utilities.
 */
const inView = `@layer base{:where(img[data-pakshi-focus]){object-position:var(--pakshi-focus)}}`;

/** A private picture has a signature in its address already. */
const inWidth = (url: string, width: number) =>
  `${url}${url.includes("?") ? "&" : "?"}width=${width}`;
