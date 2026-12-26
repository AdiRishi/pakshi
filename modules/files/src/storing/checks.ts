import type { Said } from "@repo/definition/texts";
import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Accepts } from "../files.ts";
import { forVisitors } from "../texts/index.ts";

/** Cloudflare Images reads no larger image, and one is in memory while its details are removed. */
export const mostImageMb = 20;
export const megabyte = 1024 * 1024;

const refused = (says: Said, fix?: string) =>
  staffRefusal("invalid", says, fix === undefined ? {} : { fix });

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
  if (!size) return yield* refused(forVisitors.said("file.empty"));
  if (size > mostMb * megabyte)
    return yield* refused(
      forVisitors.said("file.tooLarge", { size: mostMb }),
      image ? undefined : "Allow larger files with maxMb in the field.",
    );
  const claimed = cleanType(type);
  if (types && !types.includes(claimed))
    return yield* refused(
      forVisitors.said("file.kind", { kind: claimed, allowed: { oneOf: types } }),
    );
  return claimed;
});
