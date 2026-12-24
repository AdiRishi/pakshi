import { Buffer } from "node:buffer";

import type { Client } from "pakshi";
import { answerRange } from "pakshi/server";

import type config from "../pakshi.config";
import { isWalkId } from "./audio-walks";
import { isLocale } from "./locale";

const tracks = import.meta.glob<string>("./recordings/*.mp3", {
  eager: true,
  query: "?inline",
  import: "default",
});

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
  headers.set("Content-Length", String(data.length));
  const whole = new Response(request.method === "HEAD" ? null : data, { headers });
  return answerRange(request, whole);
}
