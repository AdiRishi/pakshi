import { once } from "node:events";
import { get, type IncomingMessage } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const swallowed = `Cloudflare answers a visit to a page below /pakshi/ with the app's own index.html, because of not_found_handling. So nobody could sign in or pay there. Let the Worker answer first, in the "assets" of its configuration, and name every address there that your Worker answers today:
  "run_worker_first": ["/pakshi/*", "/api/*"]
In cloudflare.config.ts, this is runWorkerFirst. Without the others, they would get index.html too.`;

/** `fetch` can't say that it opens a page. The server may still be starting. */
async function open(address: URL, headers: Readonly<Record<string, string>>) {
  for (let tries = 0; tries < 20; tries += 1) {
    const request = get(address, {
      headers: { ...headers, Accept: "text/html", "Sec-Fetch-Mode": "navigate" },
    });
    // SAFETY: Node gives the answer with this event.
    const answered = (await once(request, "response").catch(() => null)) as
      | [IncomingMessage]
      | null;
    if (answered) return answered[0].resume();
    await delay(500);
  }
  return null;
}

/**
 * What to say about an app whose files stand in for the pages of Pakshi, or `null`. Only a visit in a
 * browser shows it, so the Runtime asks for what it knows as a browser would.
 */
export async function problemWithVisits(address: string, proof: Readonly<Record<string, string>>) {
  const answer = await open(new URL("/pakshi/definition", address), proof);
  return answer?.headers["content-type"]?.startsWith("text/html") === true ? swallowed : null;
}
