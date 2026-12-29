import type { SiteDefinition } from "@repo/definition";
import {
  isUnknownRelease,
  releaseHeaderName,
  releasePath,
  requestHeaderName,
} from "@repo/definition/hosting";
import { sha256 } from "@repo/definition/values";
import { appUserHeader, type CallAnswer } from "@repo/definition/wire";
import { writeLine } from "@repo/module/log";

import { authorError } from "../author-error.ts";
import type { SiteBindings } from "./join-site.ts";
import type { Work } from "./log.ts";
import { offlineFor } from "./page.ts";

/** In bytes. A copy of a longer body would fill the Worker's memory. */
const mostKept = 1_000_000;

const isShort = ({ body, headers }: Request) =>
  body === null || Number(headers.get("Content-Length") ?? Infinity) <= mostKept;

/** The owner reads in the log what doesn't fit. A visitor only hears that there is a problem. */
async function whyNot(told: Response, work: Work, isOwn: boolean, message: string) {
  // SAFETY: Pakshi's own Runtime answers, and with 422 it says why.
  const { refused } =
    told.status === 422
      ? ((await told.json()) as { readonly refused: string })
      : { refused: `Pakshi's Runtime answered a new release with the status ${told.status}.` };
  // It only speaks about the definition, which nobody but the site's author has written.
  writeLine("error", { what: "Pakshi can't use this release", request: work.request }, refused);
  return isOwn
    ? Response.json({ failed: refused } satisfies CallAnswer)
    : new Response(message, { status: 503 });
}

/** An app that exists already gets its bindings from its owner, who can have forgotten this one. */
export function runtimeIn({ PAKSHI }: Partial<SiteBindings>) {
  if (!PAKSHI) throw authorError(noBinding);
  return PAKSHI;
}
const noBinding =
  'This Worker has no binding PAKSHI to Pakshi\'s Runtime. Add it to the configuration of the Worker, as in "services": [{ "binding": "PAKSHI", "service": "my-app-runtime", "props": { "door": "site" } }].';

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
    /** The site can send its own files again. A visitor's upload is a stream. */
    async ask(
      env: SiteBindings,
      source: Request | (() => Request),
      work: Work,
      readUser?: () => Promise<string | null>,
    ) {
      const runtime = runtimeIn(env);
      const user = await readUser?.();
      const release = await (name ??= sha256(text));
      const isOwn = typeof source === "function";
      const send = (request: Request) => {
        if (isOwn) request.headers.set(requestHeaderName, work.request);
        request.headers.delete(appUserHeader);
        if (user) request.headers.set(appUserHeader, user);
        request.headers.set(releaseHeaderName, release);
        return runtime.fetch(request);
      };
      const request = isOwn ? source() : source;
      const again = !isOwn && isShort(request) ? request.clone() : null;
      const answer = await send(request);
      if (!isUnknownRelease(answer)) return answer;
      const told = await runtime.fetch(
        new Request(new URL(releasePath, "https://runtime"), { method: "POST", body: text }),
      );
      if (told.ok && isOwn) return send(source());
      if (told.ok && again) return send(again);
      const message = offlineFor(request, definition)("retry");
      if (!told.ok) return whyNot(told, work, isOwn, message);
      return new Response(message, { status: 503, headers: { "Retry-After": "1" } });
    },
  };
}
