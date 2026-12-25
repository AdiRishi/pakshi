import { staffRefusal, type Words } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Accepts } from "../files.ts";

/** Cloudflare Images reads no larger image, and one is in memory while its details are removed. */
export const mostImageMb = 20;
export const megabyte = 1024 * 1024;

const refused = (words: Words, fix?: string) =>
  staffRefusal("invalid", words, fix === undefined ? {} : { fix });

/** Some systems allow names that a download can't have, such as one with a line break. */
export function cleanName(name: string) {
  const cleaned = name
    .toWellFormed()
    .replaceAll(/[/\\\p{Cc}]+/gu, " ")
    .trim()
    .slice(-200);
  return /^\.*$/u.test(cleaned) ? "file" : cleaned;
}

/** The browser says what a file is, and anybody can write anything there. */
function cleanType(type: string) {
  const [plain = ""] = type.toLowerCase().split(";");
  return /^[a-z]+\/[a-z0-9.+-]+$/u.test(plain) ? plain : "application/octet-stream";
}

/** Refuses what the field doesn't take, before anything is stored. */
export const checkFile = Effect.fnUntraced(function* (
  { size, type }: Pick<File, "size" | "type">,
  { image, types }: Accepts,
  mostMb: number,
) {
  if (!size) return yield* refused({ en: "This file is empty.", fr: "Ce fichier est vide." });
  if (size > mostMb * megabyte)
    return yield* refused(
      {
        en: `This file is larger than ${mostMb} MB.`,
        fr: `Ce fichier dépasse ${mostMb} Mo.`,
      },
      image ? undefined : "Allow larger files with maxMb in the field.",
    );
  const claimed = cleanType(type);
  if (types && !types.includes(claimed))
    return yield* refused({
      en: `This file is ${claimed}. Use ${types.join(" or ")}.`,
      fr: `Ce fichier est de type ${claimed}. Utilisez ${types.join(" ou ")}.`,
    });
  return claimed;
});
