import { Database, hash, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** No payment needs more tries than this at one provider. */
const mostTries = 12;
const tries = (["checkout", "charge"] as const).flatMap((about) =>
  Array.from({ length: mostTries }, (_, number) => ({ about, number })),
);

const readSite = rowsOf(Schema.Struct({ tag: Schema.String }));

/** Names for everything that this site asks a provider for. Reading them once is enough for many. */
export const names = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [site] = yield* readSite(sql`SELECT tag FROM payments_site`);
  if (!site) return yield* Effect.die(new Error("This site has no tag for its payments."));
  /**
   * Makes a name out of what something is for, in the form of a UUID. Asking twice for the same
   * thing, after a crash or from a restored backup, then is the same question. The first eight
   * digits are this site's own, because two sites can share an account.
   */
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
    /** Every name that a page or a charge of a payment can have. */
    triesOf: (payment: string) =>
      Effect.forEach(tries, (one) =>
        Effect.map(nameFor(one.about, payment, one.number), (name) => ({ ...one, name })),
      ),
    /** Whether a provider's name for something is one that this site gave. */
    isOurs: (name: string) => name.startsWith(`${site.tag}-`),
  };
});
export type Names = Effect.Success<typeof names>;

/** One name, as `names` makes it. */
export const nameFor = (...what: readonly (string | number)[]) =>
  Effect.flatMap(names, (all) => all.nameFor(...what));

/** For a refund that the site or staff have named themselves, so that it is one after a restore too. */
export const nameOfOnce = (attempt: string, payment: string, target: string, once: string) =>
  nameFor("refund", attempt, "once", target, once, payment);
