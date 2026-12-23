import type { MediaAsset, MediaView } from "@pakshi/staff";
import clsx from "clsx";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import type { Images } from "./data.ts";
import { Photo } from "./photo.tsx";

/** Keeps a panorama or a tall screenshot from taking over its row. */
function ratioOf({ width, height }: Pick<MediaView, "width" | "height">) {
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
      {images.hasNextPage && (
        <div className="pt-6">
          <Button
            pending={images.isFetchingNextPage}
            onClick={() => {
              images.fetchNextPage().catch(reportError);
            }}
          >
            {t("images.more")}
          </Button>
        </div>
      )}
    </>
  );
}

export const tileClass = "group block w-full text-left";

/** The inside of a tile. Its caption is the alt text, since that is what visitors depend on. */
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
        <Photo
          image={asset}
          alt=""
          sizes={`${Math.round(ratio * 14)}rem`}
          className="size-full object-contain"
        />
      </span>
      {asset.alt ? (
        <span className="text-muted group-hover:text-ink mt-1.5 block truncate transition-colors duration-150">
          {asset.alt}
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
