import type { Client } from "pakshi";

import type config from "../pakshi.config";
import { isWalkId } from "./audio-walks";
import { isLocale } from "./locale";

const headers = { "Cache-Control": "private, no-store" };

/** Sends the sound of one stop. The first stop of every walk is free. */
export async function recording(request: Request, site: Client<typeof config>) {
  if (request.method !== "GET")
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET" } });
  const [locale, walk, stop, ...extra] = new URL(request.url).pathname
    .slice("/api/audio/".length)
    .split("/");
  if (!locale || !isLocale(locale) || !walk || !isWalkId(walk) || extra.length)
    return new Response(null, { status: 404, headers });
  // `access` belongs to whoever is signed in. Nothing in the address can change that.
  if (stop !== "1" && !(await site.access.has(walk)))
    return new Response(null, { status: 403, headers });
  const { items } = await site.data.recordings.list({
    where: { walk, stop: Number(stop) || 0 },
    limit: 1,
  });
  const [found] = items;
  return found
    ? site.media.readPrivate(found.track, "original", request)
    : new Response(null, { status: 404, headers });
}
