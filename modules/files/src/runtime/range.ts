export interface Part {
  readonly offset: number;
  readonly length: number;
}

/**
 * The part of a file that a video player asks for. `null` stands for the whole file, also when the
 * header makes no sense or asks for several parts, as HTTP allows.
 */
export function readRange(header: string | undefined, size: number): Part | "outside" | null {
  const [, first = "", last = ""] = /^bytes=(\d*)-(\d*)$/u.exec(header ?? "") ?? [];
  if (!first && !last) return null;
  const offset = first ? Number(first) : Math.max(size - Number(last), 0);
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  if (offset >= size) return "outside";
  return end < offset ? null : { offset, length: end - offset + 1 };
}
