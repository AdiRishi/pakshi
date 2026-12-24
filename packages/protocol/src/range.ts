export interface ByteRange {
  readonly offset: number;
  /** Zero if the file has no such bytes. */
  readonly length: number;
}

/**
 * Reads which part of a file a request asks for. Undefined stands for the whole file. A server may
 * answer with that to any range it does not know, and has to if the browser holds another version.
 */
export function readRange(
  headers: Pick<Headers, "get">,
  size: number,
  etag: string | null,
): ByteRange | undefined {
  const known = headers.get("If-Range");
  if (known !== null && known !== etag) return undefined;
  const [, first, last] = /^bytes=(\d*)-(\d*)$/u.exec(headers.get("Range") ?? "") ?? [];
  if (!first && !last) return undefined;
  if (first && last && Number(last) < Number(first)) return undefined;
  const offset = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last) + 1, size) : size;
  return { offset, length: Math.max(0, end - offset) };
}
