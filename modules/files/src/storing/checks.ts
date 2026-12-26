import { readFileType } from "@repo/definition";
import type { Said } from "@repo/definition/texts";
import { staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Accepts } from "../files.ts";
import { forVisitors } from "../texts/index.ts";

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

/** Refuses what the field doesn't take, before anything is stored. */
export const checkFile = Effect.fnUntraced(function* (
  file: Pick<File, "size" | "type">,
  { image, types = [], ...accepts }: Accepts,
  mostMb: number,
) {
  const read = readFileType(file, { ...accepts, ...(types.length && { types }) }, mostMb);
  if ("type" in read) return read.type;
  switch (read.wrong.is) {
    case "empty":
      return yield* refused(forVisitors.said("file.empty"));
    case "too large":
      return yield* refused(
        forVisitors.said("file.tooLarge", { size: mostMb }),
        image ? undefined : "Allow larger files with maxMb in the field.",
      );
    case "another type":
      return yield* refused(
        forVisitors.said("file.kind", { kind: read.wrong.type, allowed: { oneOf: types } }),
      );
  }
});
