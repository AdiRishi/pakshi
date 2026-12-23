import { Buffer } from "node:buffer";

import type { Client } from "pakshi";

import type config from "../pakshi.config";
import { isWalkId } from "./audio-walks";
import { isLocale } from "./locale";

const tracks = import.meta.glob<string>("./recordings/*.mp3", {
  eager: true,
  query: "?inline",
  import: "default",
});

function range(header: string, size: number) {
  const bytes = /^bytes=(\d*)-(\d*)$/u.exec(header);
  if (!bytes || (!bytes[1] && !bytes[2])) return null;
  const start = bytes[1] ? Number(bytes[1]) : Math.max(0, size - Number(bytes[2]));
  const end = bytes[1] && bytes[2] ? Math.min(size - 1, Number(bytes[2])) : size - 1;
  return start <= end ? { start, end } : null;
}

export async function recording(request: Request, access: Client<typeof config>["access"]) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (request.method !== "GET" && request.method !== "HEAD") {
    headers.set("Allow", "GET, HEAD");
    return new Response(null, { status: 405, headers });
  }
  const [locale, walk, stop, ...extra] = new URL(request.url).pathname
    .slice("/api/audio/".length)
    .split("/");
  const track = tracks[`./recordings/${walk}-${stop}.mp3`];
  if (!track || !locale || !isLocale(locale) || !walk || !isWalkId(walk) || extra.length)
    return new Response(null, { status: 404, headers });
  if (stop !== "1" && !(await access.has(walk)))
    return new Response(null, { status: 403, headers });

  const data = Buffer.from(track.slice(track.indexOf(",") + 1), "base64");
  headers.set("Content-Type", "audio/mpeg");
  headers.set("Accept-Ranges", "bytes");
  const requested = request.headers.get("Range");
  if (requested && request.method === "GET") {
    const part = range(requested, data.length);
    if (!part) {
      headers.set("Content-Range", "bytes */" + data.length);
      return new Response(null, { status: 416, headers });
    }
    const { start, end } = part;
    headers.set("Content-Range", `bytes ${start}-${end}/${data.length}`);
    return new Response(data.subarray(start, end + 1), { status: 206, headers });
  }
  headers.set("Content-Length", String(data.length));
  return new Response(request.method === "HEAD" ? null : data, { headers });
}
