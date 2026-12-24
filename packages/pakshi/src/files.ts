import { readRange } from "@repo/protocol";

/** The Site Worker's `ASSETS`, which reads the files in `public` and those that Vite makes. */
export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

/**
 * Cuts the part that the request asks for out of a whole file. An audio or video player needs this
 * to skip ahead, and Safari needs it to play at all.
 */
async function answerRange(request: Request, whole: Response): Promise<Response> {
  if (whole.status !== 200) return whole;
  const headers = new Headers(whole.headers);
  headers.set("Accept-Ranges", "bytes");
  if (request.method !== "GET" || !request.headers.has("Range"))
    return new Response(whole.body, { headers });
  // Cloudflare doesn't tell a Worker how long a public file is, so this has to read all of it.
  const file = await whole.bytes();
  const size = file.byteLength;
  const range = readRange(request.headers, size, headers.get("ETag"));
  if (!range) return new Response(file, { headers });
  headers.delete("Content-Length");
  const { offset, length } = range;
  if (!length) {
    headers.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${size}`);
  return new Response(file.subarray(offset, offset + length), { status: 206, headers });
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
