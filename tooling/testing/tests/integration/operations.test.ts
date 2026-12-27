import { type SiteDefinition, siteFormat } from "@repo/definition";
import { contract, operation } from "@repo/module/contract";
import { Database, defineModule, Limits, Refusal, savedWith } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { openModules } from "../../src/modules.ts";

const definition: SiteDefinition = {
  format: siteFormat,
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const seats = contract("seats", {
  operations: {
    book: operation({
      says: "Books a seat for somebody, while there is one.",
      input: { name: Schema.String },
      output: Schema.Void,
    }),
  },
});

/** A hall with two seats. It writes first and looks afterwards, as only one transaction allows. */
const seatsModule = defineModule(seats, {
  migrations: [["CREATE TABLE seats (name TEXT NOT NULL) STRICT"]],
  handlers: {
    book: Effect.fnUntraced(
      function* ({ name }: { readonly name: string }) {
        const { sql } = yield* Database;
        yield* sql`INSERT INTO seats (name) VALUES (${name})`;
        const taken = yield* sql`SELECT name FROM seats`;
        if (taken.length > 2)
          return yield* new Refusal({ code: "full", message: "The hall is full." });
      },
      Effect.catchTag("SqlError", Effect.die),
    ),
  },
});

it("saves nothing of an operation that refuses after it wrote", async () => {
  const hall = await openModules({ modules: [seatsModule], layer: Layer.empty, definition });
  for (const name of ["Asha", "Ben"]) await hall.ask("seats.book", { name });
  expect(await hall.ask("seats.book", { name: "Chen" })).toMatchObject({
    refused: { message: "The hall is full." },
  });
  expect(await hall.rows("SELECT name FROM seats")).toEqual([{ name: "Asha" }, { name: "Ben" }]);
});

it("counts a limit only where a refusal can't take the count back", async () => {
  const hall = await openModules({ modules: [seatsModule], layer: Layer.empty, definition });
  const take = Effect.flatMap(Limits, (limits) =>
    limits.take([{ name: ["sign in", "asha"], most: 1, minutes: 5 }]),
  );
  const inside = Effect.flatMap(Database, ({ transaction }) => transaction(take));
  await expect(hall.during(inside)).rejects.toThrow("Take it first.");
  expect([await hall.during(take), await hall.during(take)]).toEqual([true, false]);

  // Whoever is stopped by it has done nothing, so the activity log says nothing.
  const logged = Effect.flatMap(Database, ({ sql }) =>
    savedWith([sql`INSERT INTO seats (name) VALUES ('a line of the log')`])(take),
  );
  await hall.during(logged);
  expect(await hall.rows("SELECT name FROM seats")).toEqual([]);
});

it("keeps each site's sign-in limit and clock independent across releases", async () => {
  const open = () =>
    openModules({ modules: [], layer: Layer.empty, definition, clock: { now: 0 } });
  const [first, second] = await Promise.all([open(), open()]);
  const signIn = Limits.use((limits) =>
    limits.take([{ name: ["sign in", "asha"], most: 1, minutes: 5 }]),
  );
  expect(await first.during(signIn)).toBe(true);
  expect(await second.during(signIn)).toBe(true);

  await second.release({ ...definition, name: "A new choir" });
  await first.advanceTo(300_000);
  expect(await first.during(signIn)).toBe(true);
  expect(await second.during(signIn)).toBe(false);
});
