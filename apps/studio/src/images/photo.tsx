import type { MediaView } from "@pakshi/staff";
import clsx from "clsx";
import { File, FileText, Film, Music } from "lucide-react";
import { useState } from "react";

import { imageUrl } from "./data.ts";

/** Stands in for a file that has no picture of its own. */
export function FileIcon({ type, className }: { type: string; className: string }) {
  const Icon = type.startsWith("audio/")
    ? Music
    : type.startsWith("video/")
      ? Film
      : type === "application/pdf" || type.startsWith("text/")
        ? FileText
        : File;
  return <Icon aria-hidden className={className} />;
}

interface PhotoProps {
  image: MediaView;
  /** How wide the image appears, so the browser downloads no more than it needs. */
  sizes: string;
  /** Empty where nearby text already describes the image. */
  alt: string;
  className?: string;
}

export function Photo({ image, sizes, alt, className }: PhotoProps) {
  const { id, width, height, variants } = image;
  const [failed, setFailed] = useState(false);
  if (failed) return <Missing className={className} />;
  return (
    <img
      src={imageUrl(id, "small")}
      srcSet={variants
        .map((variant) => `${imageUrl(id, variant.size)} ${variant.width}w`)
        .join(", ")}
      sizes={sizes}
      width={width}
      height={height}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

/** A small square crop for places that only know a file's ID. Not every file is an image. */
export function Thumbnail({ id, className }: { id: string; className: string }) {
  const [failed, setFailed] = useState<string>();
  if (failed === id) return <Missing className={className} />;
  return (
    <img
      src={imageUrl(id, "small")}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(id)}
      className={clsx("bg-mist shrink-0 rounded-md object-cover", className)}
    />
  );
}

function Missing({ className }: { className: string | undefined }) {
  return (
    <span
      className={clsx("bg-mist text-muted grid shrink-0 place-items-center rounded-md", className)}
    >
      <File aria-hidden className="size-4" />
    </span>
  );
}
