import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import * as Tracer from "effect/Tracer";

import { isPlain } from "./line.ts";
import { describe } from "./work.ts";

/**
 * What Effect says about a span that has nothing private in it. It would also give the address with
 * its question, the headers and the text of the SQL.
 */
const known = new Set([
  "http.request.method",
  "http.response.status_code",
  "http.route",
  "db.system.name",
  "db.operation.name",
  "db.operation.batch.size",
  "error.type",
]);

/** Lets only what is known pass from the spans of a tracer, so that no value gets into a trace. */
export const guarded = (tracer: Tracer.Tracer) =>
  Tracer.make({
    span(options) {
      const span = tracer.span({ ...options, name: isPlain(options.name) ? options.name : "work" });
      const attribute = span.attribute.bind(span);
      const end = span.end.bind(span);
      // The tracer knows its own spans by their class, so this has to stay the same one.
      return Object.assign(span, {
        attribute: <Value>(key: string, value: Value) => {
          const isShort =
            Predicate.isNumber(value) || (Predicate.isString(value) && isPlain(value));
          if (known.has(key) && isShort) attribute(key, value);
        },
        end: (at: bigint, exit: Exit.Exit<unknown, unknown>) => {
          if (Exit.isFailure(exit)) {
            const { error } = describe(exit.cause);
            // A refusal has none, because Cloudflare would count it as an error.
            if (error !== undefined) attribute("error.type", error);
          }
          // Cloudflare writes the error of a span into the log, also if the site has no traces. A
          // refusal would look like a failure there, and a failure would be there twice.
          end(at, Exit.void);
        },
        event: () => {},
      });
    },
    ...(tracer.context && { context: tracer.context }),
  });
