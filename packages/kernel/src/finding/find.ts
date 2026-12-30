import { write } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  defineModule,
  letOthersIn,
  log,
  mayWork,
  type Module,
  staffReader,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { find } from "./contract.ts";

/** Enough to see whether it is there. The list itself has the rest. */
const mostOfEach = 5;

/** Asks each module for what it finds. One that this person may not see isn't asked at all. */
const findIn = <Services>(modules: readonly Module<Services>[]) =>
  Effect.fnUntraced(function* ({ words }: InputOf<typeof find, "everything">) {
    const { staff } = yield* Call;
    const reader = yield* staffReader;
    const finders = yield* Effect.forEach(modules, ({ finds }) => finds ?? Effect.succeed([]));
    return yield* Effect.forEach(
      finders.flat().filter(({ needs, directory }) => mayWork(staff, needs, directory)),
      ({ label, find: ask }) =>
        // Each part can look at everything that it has.
        Effect.andThen(letOthersIn, ask(words, mostOfEach)).pipe(
          Effect.map((found) => ({
            hasFailed: false,
            items: found.map(({ title, hint = null, at = null, opens }) => ({
              title,
              hint,
              at,
              opens,
            })),
          })),
          // What the others found is worth more than an error.
          Effect.catchCause((cause) =>
            Effect.as(log.error("A part of the search failed", cause), {
              hasFailed: true,
              items: [],
            }),
          ),
          Effect.map((found) => ({
            label: write(label, reader),
            ...found,
          })),
        ),
      { concurrency: 4 },
    );
  });

/** One search over what these modules keep. */
export const findModule = <Services>(modules: readonly Module<Services>[]) =>
  defineModule(find, { migrations: [], handlers: { everything: findIn(modules) } });
