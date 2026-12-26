import type { FieldDefinition } from "@repo/definition";
import type { Accepts, DescribedFile } from "@repo/files";

export const anImage: Accepts = { image: true };
export const anyFile: Accepts = { image: false };

/** What a field with pictures or files takes. */
export const acceptsOf = (field: FieldDefinition): Accepts =>
  field.kind === "file"
    ? {
        ...anyFile,
        ...(field.types ? { types: field.types } : undefined),
        ...(field.maxMb === undefined ? undefined : { maxMb: field.maxMb }),
      }
    : anImage;

/** Why a stored file can't stand in a place, or `undefined` if it can. */
export function misfit(
  file: Pick<DescribedFile, "width" | "type" | "bytes">,
  { image, types, maxMb = Infinity }: Accepts,
) {
  if (image && !file.width) return "picture";
  if (types && !types.includes(file.type)) return "type";
  return file.bytes > maxMb * 1024 * 1024 ? "size" : undefined;
}
