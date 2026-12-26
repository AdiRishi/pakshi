import { placesIn, textNamed } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import type * as Effect from "effect/Effect";

import { loggingOf } from "../calls/contract.ts";
import type { Answer } from "../calls/dispatch.ts";
import type { Module } from "../module.ts";
import type { Logging } from "./thing.ts";
import { withLine } from "./write.ts";

interface Logged extends Logging {
  /** The whole name of the sentence about it. */
  readonly did: string;
}

/** What somebody can ask at one of the two doors: Studio's, or that of the site's own code. */
const askedAt = <Services>(
  door: "staff" | "site",
  { operations = [], staff, calls }: Module<Services>,
) => [
  ...operations.flatMap(({ name, about }) =>
    door === "staff" && !about.who.staff ? [] : [[name, about.logging] as const],
  ),
  ...[...((door === "staff" ? staff : calls)?.requests ?? [])].map(
    ([name, call]) => [name, loggingOf(call)] as const,
  ),
];

/**
 * Writes the lines of the activity log around whatever a person does at this door. It stops the
 * Runtime from starting if an operation has no sentence or nobody can read what it is about, so no
 * line can say less than it should.
 */
export function activityAt<Services>(door: "staff" | "site", modules: readonly Module<Services>[]) {
  const things = Object.fromEntries(
    modules.flatMap(({ things: some = {} }) => Object.entries(some)),
  );
  const logs = new Map(
    modules.flatMap((one) =>
      askedAt(door, one).map(([name, logging]): [string, Logged] => [
        name,
        { ...logging, did: `${one.texts ?? `${one.id}.staff`}.did.${name}` },
      ]),
    ),
  );
  for (const [name, { log, thing, did }] of logs) {
    if (log === "never") continue;
    if (thing !== undefined && !(thing in things))
      throw new Error(`${name} is about "${thing}", and no module has that in its things.`);
    const text = textNamed(did);
    if (text === undefined)
      throw new Error(`The activity log has no sentence for ${name}. Its name is "${did}".`);
    if (thing === undefined && placesIn(text).size)
      throw new Error(`"${did}" has a place, and ${name} doesn't say what it is about.`);
  }
  return <R>(operation: string, input: Json, work: Effect.Effect<Answer, never, R>) => {
    const logged = logs.get(operation);
    return logged ? withLine({ operation, input, things, ...logged }, work) : work;
  };
}
