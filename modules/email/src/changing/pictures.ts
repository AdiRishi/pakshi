import type { Medium } from "@repo/files/contract";
import type { InputOf } from "@repo/module/contract";
import { type Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { email } from "../contract/index.ts";
import { forStaff } from "../texts/staff/index.ts";

/** Outlook and Gmail leave out an SVG, and Outlook a WebP. */
const shownEverywhere = new Set(["image/png", "image/jpeg", "image/gif"]);
const megabyte = 1_000_000;

// Only a picture that Pakshi has read has a size. The type of any other file is what somebody says.
export const isEmailPicture = (picture: Pick<Medium, "width" | "type" | "bytes">) =>
  picture.width > 0 && shownEverywhere.has(picture.type) && picture.bytes <= megabyte;

export type ReadMedia<Services> = (
  ids: readonly string[],
) => Effect.Effect<readonly Medium[], never, Services | Call>;

export const draftPictures = Effect.fnUntraced(function* <Services>(
  readMedia: ReadMedia<Services>,
  { parts }: InputOf<typeof email, "preview_draft">,
) {
  const ids = parts.flatMap((part) =>
    "picture" in part && part.picture?.file ? [part.picture.file] : [],
  );
  const media = ids.length ? yield* readMedia(ids) : [];
  const paths = new Map(media.filter(isEmailPicture).map(({ id, url }) => [id, url]));
  const available = (part: (typeof parts)[number]) => {
    if (!("picture" in part)) return true;
    const { picture } = part;
    return picture !== null && (picture.file === null || paths.has(picture.file));
  };
  return { paths, available };
});

export const unavailable = (index: number) =>
  staffRefusal("invalid", forStaff.said("draft.picture"), { fields: [`parts.${index}`] });
