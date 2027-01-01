import { usualMostMb } from "@repo/definition";
import type { InputOf } from "@repo/module/contract";

import type { files } from "../contract/index.ts";
import type { Accepts } from "../files.ts";

/** R2 wants the same size for all parts but the last, and at least 5 MiB. */
export const partBytes = 8 * 1024 * 1024;

/** The largest file, in MB. */
const mostMb = 5 * 1024;
/** What the field takes. Pakshi has to read a whole image, so it never takes a larger one. */
export const acceptsOf = ({
  image,
  types,
  maxMb,
}: InputOf<typeof files, "start_upload">["accepts"]) =>
  ({
    image,
    ...(types && { types }),
    maxMb: Math.min(maxMb ?? mostMb, image ? usualMostMb : mostMb),
  }) satisfies Accepts;

export const countOf = (bytes: number) => Math.ceil(bytes / partBytes);
/** The size of one part, or 0 for a number that the file doesn't have. */
export const sizeOf = (bytes: number, number: number) =>
  Number.isInteger(number) && number > 0
    ? Math.min(Math.max(bytes - (number - 1) * partBytes, 0), partBytes)
    : 0;
