import type { SiteDefinition } from "@repo/definition";
import { releaseHeaderName, releasePath, unknownRelease } from "@repo/definition/hosting";
import { sha256 } from "@repo/definition/values";
import type { CallAnswer } from "@repo/definition/wire";

import type { SiteBindings } from "../worker.ts";

/** In bytes. A copy of a longer body would fill the Worker's memory. */
const mostKept = 1_000_000;

const isShort = ({ body, headers }: Request) =>
  body === null || Number(headers.get("Content-Length") ?? Infinity) <= mostKept;

/** Only the site's own code hears what is wrong with it. */
async function whyNot(told: Response, isOwn: boolean) {
  if (!isOwn) return new Response("This isn't there for the moment.", { status: 503 });
  // SAFETY: Pakshi's own Runtime answers, and with 422 it says why.
  const { refused } =
    told.status === 422
      ? ((await told.json()) as { readonly refused: string })
      : { refused: `Pakshi's Runtime answered a new release with the status ${told.status}.` };
  return Response.json({ failed: refused } satisfies CallAnswer);
}

/**
 * Asks the Runtime for a release. The first time that the Runtime hears of one, it wants to know what
 * the site is, and then the same request goes out again. So nothing has to happen between a
 * deployment and its first visitor.
 */
export function introduce(definition: SiteDefinition) {
  const text = JSON.stringify(definition);
  let name: Promise<string> | undefined;

  return {
    text,
    /** `isOwn` for what the site's code asks, whose files are in memory anyway. */
    async ask({ PAKSHI }: SiteBindings, request: Request, { isOwn = false } = {}) {
      request.headers.set(releaseHeaderName, await (name ??= sha256(text)));
      const again = isOwn || isShort(request) ? request.clone() : null;
      const answer = await PAKSHI.fetch(request);
      if (answer.status !== unknownRelease) return answer;
      const told = await PAKSHI.fetch(
        new Request(new URL(releasePath, "https://runtime"), { method: "POST", body: text }),
      );
      if (!told.ok) return whyNot(told, isOwn);
      return again
        ? PAKSHI.fetch(again)
        : new Response("Try again.", { status: 503, headers: { "Retry-After": "1" } });
    },
  };
}
