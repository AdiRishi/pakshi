import { fileTypes, maxFileBytes, type Question } from "@pakshi/staff";

export type FileType = (typeof fileTypes)[number];
export type FileQuestion = Extract<Question, { control: "file" }>;

export const fileTypeNames: Record<FileType, string> = {
  "application/pdf": "PDF",
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WebP",
};

const extensions: Record<FileType, RegExp> = {
  "application/pdf": /.\.pdf$/i,
  "image/jpeg": /.\.jpe?g$/i,
  "image/png": /.\.png$/i,
  "image/webp": /.\.webp$/i,
};

const megabyte = 1024 * 1024;

/** Includes the current limit, because the site's code can start a question with any size. */
export function sizeChoices(current: number) {
  const sizes = new Set([1, 2, 4, 8].map((size) => size * megabyte).concat(current));
  return [...sizes].filter((size) => size <= maxFileBytes).toSorted((a, b) => a - b);
}

/** The same order everywhere, so ticking a type off and on again leaves no change behind. */
export function inOrder(accept: readonly FileType[]) {
  return fileTypes.filter((type) => accept.includes(type));
}

export function fileProblem({ accept, maxBytes }: FileQuestion, { name, size }: File) {
  if (!accept.some((type) => extensions[type].test(name))) return "fileType";
  if (!size) return "fileEmpty";
  if (size > maxBytes) return "fileSize";
}
