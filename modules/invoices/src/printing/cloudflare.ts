import type { BrowserRun } from "@cloudflare/workers-types";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { forStaff } from "../texts/staff/index.ts";
import { Printer, PrintFailed } from "./printer.ts";

/** Pakshi Cloud stops a job after 30 seconds. One document takes less than two. */
const patience = 20_000;

/** The other limit is for each second, and it is over before the queue tries again. */
const usedUp = /time limit exceeded/iu;

const failed = (why: string) =>
  new PrintFailed({
    message: `Cloudflare's browser made no PDF: ${why.slice(0, 200)}`,
    ...(usedUp.test(why) && { says: forStaff.said("print.usedUp") }),
  });

/**
 * Cloudflare Browser Run. An account on the free plan gets one page every ten seconds, and ten
 * minutes a day. https://developers.cloudflare.com/browser-run/limits/
 */
export const cloudflarePrinter = (browser: BrowserRun) =>
  Layer.succeed(Printer, {
    print: Effect.fnUntraced(
      function* (html) {
        const read = <A>(answer: () => Promise<A>) =>
          Effect.tryPromise({ try: answer, catch: (cause) => failed(String(cause)) });
        const answer = yield* read(() =>
          browser.quickAction("pdf", {
            html,
            // Nobody else may get this one, also not for a few seconds.
            cacheTTL: 0,
            // The page has all that it needs, and an address in it must not lead anywhere.
            rejectRequestPattern: ["^https?:"],
            pdfOptions: { preferCSSPageSize: true, printBackground: true, timeout: patience },
          }),
        );
        if (!answer.ok) return yield* failed(yield* read(() => answer.text()));
        return new Uint8Array(yield* read(() => answer.arrayBuffer()));
      },
      Effect.timeoutOrElse({
        duration: patience,
        orElse: () => Effect.fail(failed("It took too long.")),
      }),
    ),
  });
