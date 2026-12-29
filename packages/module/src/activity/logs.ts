import type { Needs } from "@repo/definition";
import { placesIn, textNamed } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import * as Effect from "effect/Effect";

import { loggingOf } from "../calls/contract.ts";
import type { Answer } from "../calls/dispatch.ts";
import type { Module } from "../module.ts";
import type { Logging } from "./thing.ts";
import { type Besides, isSeveral, withLine } from "./write.ts";

interface JsonObject {
  readonly [key: string]: Json;
}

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
    (door === "staff" ? !about.who.staff : about.who.modules)
      ? []
      : [[name, about.logging] as const],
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
  const named = modules.flatMap(({ things: some = {} }) => Object.entries(some));
  const things = Object.fromEntries(named);
  for (const [name, read] of named)
    if (things[name] !== read) throw new Error(`Two modules have "${name}" in their things.`);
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
  return {
    around: <R>(
      operation: string,
      input: Json,
      work: Effect.Effect<Answer, never, R>,
      besides?: Besides | { readonly action: string; readonly needs: Needs },
    ) => {
      if (besides && "action" in besides) {
        const action = {
          kind: "module",
          id: null,
          name: besides.action,
          needs: besides.needs,
          fields: {},
        };
        return withLine(
          {
            operation,
            input,
            log: "change",
            did: "module.staff.did.action",
            thing: "action",
            things: { action: () => Effect.succeed(action) },
          },
          work,
        );
      }
      const logged = logs.get(operation);
      return logged ? withLine({ operation, input, things, ...besides, ...logged }, work) : work;
    },
    /** What the thing is called that an operation is about, or `null` if nobody knows. */
    nameOf: Effect.fnUntraced(function* (operation: string, input: JsonObject) {
      const read = things[logs.get(operation)?.thing ?? ""];
      const found = read && (yield* read(input));
      return !found || isSeveral(found) ? null : found.name;
    }),
  };
}
