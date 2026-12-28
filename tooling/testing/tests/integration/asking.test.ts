import { contract, operation, type OperationsOf } from "@repo/module/contract";
import {
  ask,
  Database,
  defineModule,
  Limits,
  Refusal,
  rowsOf,
  savedWith,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { openModules } from "../../src/modules.ts";
import { definition } from "./site.ts";

const forModules = { input: { name: Schema.NonEmptyString }, who: { modules: true } } as const;
const seats = contract("seats", {
  operations: {
    book: operation({ ...forModules, says: "Books the only seat.", output: Schema.Date }),
    print: operation({ ...forModules, says: "Prints.", output: Schema.Void, waits: true }),
    sign: operation({ ...forModules, says: "Forgets to say it waits.", output: Schema.Void }),
    lose: operation({ ...forModules, says: "Has a mistake.", output: Schema.Void }),
  },
});

interface Named {
  readonly name: string;
}
const write = (table: "seats" | "tickets", name: string) =>
  Effect.flatMap(Database, ({ sql }) => sql`INSERT INTO ${sql(table)} (name) VALUES (${name})`);

const bookedAt = new Date("2027-03-04T09:12:40Z");

const sign = ({ name }: Named) => Effect.andThen(write("seats", name), Effect.never);

const seatsModule = defineModule(seats, {
  migrations: [["CREATE TABLE seats (name TEXT NOT NULL) STRICT"]],
  handlers: {
    book: Effect.fnUntraced(function* ({ name }: Named) {
      const { sql, batch } = yield* Database;
      yield* batch([sql`INSERT INTO seats (name) VALUES (${name})`]);
      if ((yield* sql`SELECT name FROM seats`).length > 1)
        return yield* new Refusal({ code: "full", message: "The hall is full." });
      return bookedAt;
    }),
    print: () => Effect.never,
    sign,
    lose: () => Effect.die(new TypeError("row is undefined")),
  },
});

const named = { input: { name: Schema.String }, output: Schema.String };
const Name = Schema.Struct({ name: Schema.String });
const Ticket = Schema.Struct({ name: Schema.String, admission: Schema.String });
const readNames = rowsOf(Name);
const readTickets = rowsOf(Ticket);
const tickets = contract("tickets", {
  operations: {
    sales: operation({
      says: "Lists ticket holders, seated guests and logged sales.",
      input: {},
      reads: true,
      output: Schema.Struct({
        tickets: Schema.Array(Ticket),
        seats: Schema.Array(Name),
        activity: Schema.Array(Name),
      }),
    }),
    sell: operation({ ...named, says: "Sells a ticket with a seat." }),
    sell_anyway: operation({ ...named, says: "Sells one to stand, if there is no seat." }),
    sell_printed: operation({ ...named, says: "Asks for what waits." }),
    sell_signed: operation({ ...named, says: "Asks for what waits and doesn't say it." }),
    sell_lost: operation({ ...named, says: "Asks for what is broken." }),
  },
});

const sell = Effect.fnUntraced(function* ({ name }: Named) {
  yield* write("tickets", name);
  return (yield* ask(seats, "book", { name })).getFullYear().toString();
});
const sellAnyway = (input: Named) =>
  Effect.catchTag(sell(input), "Refusal", () =>
    Effect.as(
      Database.use(
        ({ sql }) => sql`UPDATE tickets SET admission = 'standing' WHERE name = ${input.name}`,
      ),
      "standing",
    ),
  );
const selling = (work: "print" | "sign" | "lose") => (input: Named) =>
  Effect.as(Effect.andThen(write("tickets", input.name), ask(seats, work, input)), "sold");

const ticketsModule = defineModule(tickets, {
  migrations: [
    [
      "CREATE TABLE tickets (name TEXT NOT NULL, admission TEXT NOT NULL DEFAULT 'seated') STRICT",
      "CREATE TABLE activity (name TEXT PRIMARY KEY) STRICT",
    ],
  ],
  handlers: {
    sales: Effect.fnUntraced(function* () {
      const { sql } = yield* Database;
      return {
        tickets: yield* readTickets(sql`SELECT name, admission FROM tickets ORDER BY rowid`),
        seats: yield* readNames(sql`SELECT name FROM seats ORDER BY rowid`),
        activity: yield* readNames(sql`SELECT name FROM activity ORDER BY rowid`),
      };
    }),
    sell,
    sell_anyway: sellAnyway,
    sell_printed: selling("print"),
    sell_signed: selling("sign"),
    sell_lost: selling("lose"),
  },
});

async function openHall() {
  const hall = await openModules({
    modules: [ticketsModule, seatsModule],
    layer: Layer.empty,
    definition,
  });
  const call = hall.asking<OperationsOf<typeof tickets>>();
  return { ask: hall.ask, during: hall.during, call, sales: () => call("tickets.sales", {}) };
}

const signIn = Limits.use((limits) =>
  limits.take([{ name: ["sign in", "asha"], most: 1, minutes: 5 }]),
);

it("keeps only the first sale when the second buyer cannot get a seat", async () => {
  const hall = await openHall();
  expect(await hall.call("tickets.sell", { name: "Asha" })).toBe("2027");
  await expect(hall.call("tickets.sell", { name: "Ben" })).rejects.toMatchObject({ code: "full" });
  expect(await hall.sales()).toEqual({
    tickets: [{ name: "Asha", admission: "seated" }],
    seats: [{ name: "Asha" }],
    activity: [],
  });
});

it("saves the standing ticket but rolls back the refused seat", async () => {
  const hall = await openHall();
  await hall.call("tickets.sell", { name: "Asha" });
  expect(await hall.call("tickets.sell_anyway", { name: "Chen" })).toBe("standing");
  expect(await hall.sales()).toEqual({
    tickets: [
      { name: "Asha", admission: "seated" },
      { name: "Chen", admission: "standing" },
    ],
    seats: [{ name: "Asha" }],
    activity: [],
  });
});

it("logs each completed sale and undoes a sale if its activity entry fails", async () => {
  const hall = await openHall();
  const logged = (name: string, reference: string) =>
    hall.during(
      Effect.gen(function* () {
        const { sql, transaction } = yield* Database;
        return yield* transaction(sellAnyway({ name })).pipe(
          savedWith([sql`INSERT INTO activity VALUES (${reference})`]),
        );
      }),
    );
  expect(await logged("Asha", "sale-1")).toBe("2027");
  expect(await logged("Ben", "sale-2")).toBe("standing");
  await expect(logged("Chen", "sale-2")).rejects.toMatchObject({
    _tag: "RuleBroken",
    kind: "unique",
    rule: "activity.name",
  });
  expect(await hall.sales()).toEqual({
    tickets: [
      { name: "Asha", admission: "seated" },
      { name: "Ben", admission: "standing" },
    ],
    seats: [{ name: "Asha" }],
    activity: [{ name: "sale-1" }, { name: "sale-2" }],
  });
});

it.each([
  {
    sale: "tickets.sell_printed",
    error: { message: expect.stringMatching(/seats\.print.*transaction/u) },
  },
  { sale: "tickets.sell_signed", error: { module: "seats", doing: "seats.sign", hasWaited: true } },
  { sale: "tickets.sell_lost", error: { module: "seats", doing: "seats.lose", hasWaited: false } },
] as const)(
  "names the failing operation in $sale and leaves no ticket or seat",
  async ({ sale, error }) => {
    const hall = await openHall();
    await expect(hall.call(sale, { name: "Asha" })).rejects.toMatchObject(error);
    expect(await hall.sales()).toEqual({ tickets: [], seats: [], activity: [] });
  },
);

it("refuses an empty name passed between modules before a ticket is issued", async () => {
  const hall = await openHall();
  expect(await hall.ask("tickets.sell", { name: "" })).toMatchObject({
    refused: { code: "invalid", message: expect.stringContaining("name") },
  });
  expect(await hall.sales()).toEqual({ tickets: [], seats: [], activity: [] });
});

it("hides the module-only booking operation from site callers", async () => {
  const hall = await openHall();
  expect(await hall.ask("seats.book", { name: "Asha" })).toMatchObject({
    refused: { code: "invalid", message: expect.stringContaining("seats.book") },
  });
});

it("rejects a sign-in limit inside a transaction without spending the allowance", async () => {
  const hall = await openHall();
  const inside = Database.use(({ transaction }) => transaction(signIn));
  await expect(hall.during(inside)).rejects.toThrow(/limit.*transaction/u);
  expect(await hall.during(signIn)).toBe(true);
  expect(await hall.during(signIn)).toBe(false);
});

it("records activity only for the sale that passed the sign-in limit", async () => {
  const hall = await openHall();
  const buy = (reference: string) =>
    hall.during(
      Database.use(({ sql, transaction }) =>
        Effect.flatMap(signIn, (allowed) =>
          allowed ? transaction(sell({ name: "Asha" })) : Effect.succeed("denied"),
        ).pipe(savedWith([sql`INSERT INTO activity VALUES (${reference})`])),
      ),
    );
  expect(await buy("first")).toBe("2027");
  expect(await buy("second")).toBe("denied");
  expect((await hall.sales()).activity).toEqual([{ name: "first" }]);
});

it("keeps each site's sign-in limit and clock independent across releases", async () => {
  const open = () =>
    openModules({ modules: [], layer: Layer.empty, definition, clock: { now: 0 } });
  const [first, second] = await Promise.all([open(), open()]);
  expect(await first.during(signIn)).toBe(true);
  expect(await second.during(signIn)).toBe(true);

  await second.release({ ...definition, name: "A new choir" });
  await first.advanceTo(300_000);
  expect(await first.during(signIn)).toBe(true);
  expect(await second.during(signIn)).toBe(false);
});
