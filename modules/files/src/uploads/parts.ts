import { usualMostMb } from "@repo/definition";

/** R2 wants the same size for all parts but the last, and at least 5 MiB. */
export const partBytes = 8 * 1024 * 1024;

/** The largest file, in MB. */
export const mostMb = 5 * 1024;
export const mostFor = ({ image, maxMb }: { readonly image: boolean; readonly maxMb: number }) =>
  Math.min(maxMb, image ? usualMostMb : mostMb);

export const countOf = (bytes: number) => Math.ceil(bytes / partBytes);
/** The size of one part, or 0 for a number that the file doesn't have. */
export const sizeOf = (bytes: number, number: number) =>
  Number.isInteger(number) && number > 0
    ? Math.min(Math.max(bytes - (number - 1) * partBytes, 0), partBytes)
    : 0;
