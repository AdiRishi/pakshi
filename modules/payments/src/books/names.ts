import { Database, hash, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { mostTries } from "../rules/attempts.ts";
import type { Refund } from "./rows.ts";

const abouts = ["checkout", "charge"] as const;

const readSite = rowsOf(Schema.Struct({ tag: Schema.String }));

export const names = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [site] = yield* readSite(sql`SELECT tag FROM payments_site`);
  if (!site) return yield* Effect.die(new Error("This site has no tag for its payments."));
  // Retries after a crash or restore need the same ID. Sites can share a provider account,
  // so the first eight digits identify the site.
  const nameFor = (...what: readonly (string | number)[]) =>
    Effect.map(hash(...what.map(String)), (hex) =>
      // The eights say that this is a UUID which somebody made up themselves.
      [
        site.tag,
        hex.slice(0, 4),
        `8${hex.slice(4, 7)}`,
        `8${hex.slice(7, 10)}`,
        hex.slice(10, 22),
      ].join("-"),
    );
  return {
    nameFor,
    triesOf: (terms: string, known: (about: (typeof abouts)[number]) => number = () => 0) =>
      Effect.forEach(
        abouts.flatMap((about) =>
          Array.from({ length: mostTries }, (_, number) => ({
            about,
            number: known(about) + number,
          })),
        ),
        (one) => Effect.map(nameFor(one.about, terms, one.number), (name) => ({ ...one, name })),
      ),
    isOurs: (name: string) => name.startsWith(`${site.tag}-`),
  };
});
export type Names = Effect.Success<typeof names>;

export const nameFor = (...what: readonly (string | number)[]) =>
  Effect.flatMap(names, (all) => all.nameFor(...what));

// A site can include personal data in its refund key. Store only the hash.
export const keptOnce = (once: string) => hash("once", once);

// A restore can lose the refund row. The same key must still identify the original transfer.
export const nameOfOnce = (attempt: string, payment: string, target: string, once: string) =>
  nameFor("refund", attempt, "once", target, once, payment);

export const manualRefundName = (attempt: string, refund: string) =>
  nameFor("refund", attempt, refund, "by_hand");

export const markedByHand = Effect.fnUntraced(function* ({ state, name, attemptId, id }: Refund) {
  return state === "done" && name === (yield* manualRefundName(attemptId, id));
});
