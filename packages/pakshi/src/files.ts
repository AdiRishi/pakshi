/** The Site Worker's `ASSETS`, which reads the files in `public` and those that Vite makes. */
export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

/** Reads a request for one range. A server may ignore any other kind and send the whole file. */
function readRange(header: string | null, size: number) {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/u.exec(header ?? "") ?? [];
  if (!first && !last) return undefined;
  if (first && last && Number(last) < Number(first)) return undefined;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return { start, end };
}

/**
 * Cuts the part that the request asks for out of a whole file. An audio or video player needs this
 * to skip ahead, and Safari needs it to play at all.
 */
export async function answerRange(request: Request, whole: Response): Promise<Response> {
  if (whole.status !== 200) return whole;
  const headers = new Headers(whole.headers);
  headers.set("Accept-Ranges", "bytes");
  const wanted = request.method === "GET" && request.headers.get("Range");
  const known = request.headers.get("If-Range");
  if (!wanted || (known && known !== headers.get("ETag")))
    return new Response(whole.body, { headers });
  // Cloudflare doesn't tell a Worker how long a public file is, so this has to read all of it.
  const file = await whole.bytes();
  const range = readRange(wanted, file.byteLength);
  if (!range) return new Response(file, { headers });
  headers.delete("Content-Length");
  const { start, end } = range;
  if (start > end) {
    headers.set("Content-Range", `bytes */${file.byteLength}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${file.byteLength}`);
  return new Response(file.subarray(start, end + 1), { status: 206, headers });
}

/**
 * Answers with one of the site's public files, or with the part of it that a player asks for.
 * Cloudflare itself only sends whole files. Returns nothing if there is no such file.
 */
export async function serveFile(request: Request, assets: AssetsBinding) {
  const { pathname } = new URL(request.url);
  if (!/\.[^/]+$/u.test(pathname) || !["GET", "HEAD"].includes(request.method)) return undefined;
  // Cloudflare ignores a range here, and leaves out `Cache-Control` if there is one.
  const plain = new Request(request);
  plain.headers.delete("Range");
  const whole = await assets.fetch(plain);
  return whole.status === 404 ? undefined : answerRange(request, whole);
}
