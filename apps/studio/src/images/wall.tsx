import type { MediaAsset, MediaView } from "@pakshi/staff";
import clsx from "clsx";
import { Lock } from "lucide-react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { LoadMore } from "../components/load-more.tsx";
import { isImage, type Images } from "./data.ts";
import { FileIcon, Photo } from "./photo.tsx";

/** Keeps a panorama or a tall screenshot from taking over its row. */
function ratioOf({ width, height }: Pick<MediaView, "width" | "height">) {
  if (!width || !height) return 1;
  return Math.min(2.4, Math.max(0.6, width / height));
}

/** Tiles grow in proportion to their width, so every image in a row ends up the same height. */
function tileStyle(ratio: number): CSSProperties {
  return { flex: `${ratio} 1 calc(var(--row) * ${ratio})` };
}

const wallClass =
  "flex flex-wrap gap-x-2 gap-y-4 [--row:7.5rem] after:grow-[100000] sm:gap-x-3 sm:gap-y-5 sm:[--row:10.5rem]";

/** Lets the arrow keys walk the wall, which is quicker than Tab past every caption. */
export function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
  const { currentTarget } = event;
  const tiles = [
    ...(currentTarget.closest("ul")?.querySelectorAll<HTMLElement>("a, button") ?? []),
  ];
  event.preventDefault();
  tiles[tiles.indexOf(currentTarget) + (event.key === "ArrowRight" ? 1 : -1)]?.focus();
}

interface WallProps {
  images: Images;
  /** Wraps an image in whatever opens or chooses it. */
  children: (asset: MediaAsset) => ReactNode;
}

/** Shows whole images at their own proportions, because a crop hides what an editor must judge. */
export function Wall({ images, children }: WallProps) {
  const { t } = useTranslation();
  return (
    <>
      <ul
        aria-label={t("images.title")}
        className={clsx(wallClass, "transition-opacity", images.isPlaceholderData && "opacity-60")}
      >
        {images.data?.pages.flatMap(({ items }) =>
          items.map((asset) => (
            <li key={asset.id} style={tileStyle(ratioOf(asset))} className="min-w-0">
              {children(asset)}
            </li>
          )),
        )}
      </ul>
      <LoadMore query={images} label={t("images.more")} className="pt-6" />
    </>
  );
}

export const tileClass = "group block w-full text-left";

/** The part of a file's name that says what it is, such as `PDF`. */
const endingOf = (name: string) => /\.([^.]{1,5})$/u.exec(name)?.[1]?.toUpperCase();

/** The inside of a tile. An image's caption is its alt text, because visitors depend on it. */
export function Tile({ asset, chosen = false }: { asset: MediaAsset; chosen?: boolean }) {
  const { t } = useTranslation();
  const ratio = ratioOf(asset);
  return (
    <>
      <span
        style={{ aspectRatio: ratio }}
        className={clsx(
          "bg-mist relative block overflow-hidden rounded-md after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:inset-ring",
          chosen
            ? "after:inset-ring-mint-ink after:inset-ring-3"
            : "after:inset-ring-ink/10 group-hover:after:inset-ring-ink/50 after:transition-shadow after:duration-150",
        )}
      >
        {isImage(asset) ? (
          <Photo
            image={asset}
            alt=""
            sizes={`${Math.round(ratio * 14)}rem`}
            className="size-full object-contain"
          />
        ) : (
          <span className="text-muted grid size-full place-content-center justify-items-center gap-2">
            <FileIcon type={asset.type} className="size-8" />
            <span aria-hidden className="text-sm font-medium">
              {endingOf(asset.name)}
            </span>
          </span>
        )}
        {asset.private && (
          <span className="bg-paper text-muted absolute top-1.5 right-1.5 rounded-full p-1.5">
            <Lock aria-hidden className="size-3.5" />
            <span className="sr-only">{t("images.private")}</span>
          </span>
        )}
      </span>
      {asset.alt || !isImage(asset) ? (
        <span className="text-muted group-hover:text-ink mt-1.5 block truncate transition-colors duration-150">
          {asset.alt || asset.name}
        </span>
      ) : (
        <span className="text-beak-ink mt-1.5 block truncate">
          <span className="sr-only">{asset.name}, </span>
          {t("images.noAlt")}
        </span>
      )}
    </>
  );
}

const frames = [1.5, 0.75, 1.33, 1, 1.78, 0.67, 1.5, 1.33];

/** Bare frames laid out like the wall, for when it is loading or empty. */
export function Frames({ empty = false }: { empty?: boolean }) {
  return (
    <div aria-hidden className={wallClass}>
      {frames.slice(0, empty ? 4 : undefined).map((ratio, index) => (
        <div key={index} style={tileStyle(ratio)}>
          <div
            style={{ aspectRatio: ratio }}
            className={clsx(
              "rounded-md",
              empty ? "border-control/60 border border-dashed" : "bg-mist",
            )}
          />
        </div>
      ))}
    </div>
  );
}
