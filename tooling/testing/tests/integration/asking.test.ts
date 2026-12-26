import { type SiteDefinition, siteFormat } from "@repo/definition";
import { contract, operation, type OperationsOf } from "@repo/module/contract";
import { ask, Database, defineModule, Refusal, savedWith } from "@repo/module/runtime";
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
const pause = Effect.promise(() => scheduler.wait(5));
const bookedAt = new Date("2027-03-04T09:12:40Z");

const sign = ({ name }: Named) => Effect.andThen(write("seats", name), pause);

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
    print: () => pause,
    sign,
    lose: () => Effect.die(new TypeError("row is undefined")),
  },
});

const named = { input: { name: Schema.String }, output: Schema.String };
const tickets = contract("tickets", {
  operations: {
    sell: operation({ ...named, says: "Sells a ticket with a seat." }),
    sell_anyway: operation({ ...named, says: "Sells one to stand, if there is no seat." }),
    sell_printed: operation({ ...named, says: "Asks for what waits." }),
    sell_signed: operation({ ...named, says: "Asks for what waits and doesn't say it." }),
    sell_lost: operation({ ...named, says: "Asks for what is broken." }),
  },
});

const sell = Effect.fnUntraced(function* ({ name }: Named) {
  yield* write("tickets", name);
  // A value, and not the text that it would be in JSON.
  return (yield* ask(seats, "book", { name })).getFullYear().toString();
});
const sellAnyway = (input: Named) =>
  Effect.catchTag(sell(input), "Refusal", () =>
    Effect.as(write("tickets", `${input.name}, standing`), "standing"),
  );
const selling = (work: "print" | "sign" | "lose") => (input: Named) =>
  Effect.as(Effect.andThen(write("tickets", input.name), ask(seats, work, input)), "sold");

const ticketsModule = defineModule(tickets, {
  migrations: [["CREATE TABLE tickets (name TEXT NOT NULL) STRICT"]],
  handlers: {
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
  const names = async (table: "seats" | "tickets") =>
    (await hall.rows(`SELECT name FROM ${table}`)).map(({ name }) => name);
  return { ...hall, names };
}

it("undoes only what a refused operation of another module wrote, if the first one goes on", async () => {
  const hall = await openHall();
  expect(await hall.ask("tickets.sell", { name: "Asha" })).toEqual({ ok: "2027" });
  expect(await hall.ask("tickets.sell", { name: "Ben" })).toMatchObject({
    refused: { message: "The hall is full." },
  });
  expect(await hall.names("tickets")).toEqual(["Asha"]);

  expect(await hall.ask("tickets.sell_anyway", { name: "Chen" })).toEqual({ ok: "standing" });
  expect(await hall.names("tickets")).toEqual(["Asha", "Chen", "Chen, standing"]);
  expect(await hall.names("seats")).toEqual(["Asha"]);
});

it("saves the line of the activity log with the outermost transaction, or not at all", async () => {
  const hall = await openHall();
  await hall.rows("CREATE TABLE lines (text TEXT)");
  const lines = async () => (await hall.rows("SELECT text FROM lines")).map(({ text }) => text);
  const logged = (name: string) =>
    hall.during(
      Effect.gen(function* () {
        const { sql, transaction } = yield* Database;
        const work = sellAnyway({ name });
        yield* transaction(work).pipe(savedWith([sql`INSERT INTO lines VALUES (${name})`]));
      }),
    );
  await logged("Asha");
  // The seat is refused and undone alone, and the ticket and its line stay.
  await logged("Ben");
  expect(await lines()).toEqual(["Asha", "Ben"]);

  await hall.rows("DROP TABLE lines");
  await expect(logged("Chen")).rejects.toThrow("Failed to execute");
  expect(await hall.names("tickets")).toEqual(["Asha", "Ben", "Ben, standing"]);
});

it("names the operation that waited or broke, and saves nothing", async () => {
  const hall = await openHall();
  const failing = (name: "sell_printed" | "sell_signed" | "sell_lost") =>
    hall.asking<OperationsOf<typeof tickets>>()(`tickets.${name}`, { name: "Asha" });
  await expect(failing("sell_printed")).rejects.toThrow("seats.print waits, so nobody can ask");
  await expect(failing("sell_signed")).rejects.toThrow("seats had to wait in seats.sign");
  await expect(failing("sell_lost")).rejects.toThrow("seats failed in seats.lose.");
  expect([await hall.names("tickets"), await hall.names("seats")]).toEqual([[], []]);
});

it("checks what one module gives another, as a door does", async () => {
  const hall = await openHall();
  expect(await hall.ask("tickets.sell", { name: "" })).toMatchObject({
    refused: { code: "invalid", message: expect.stringContaining("name") },
  });
  expect(await hall.names("tickets")).toEqual([]);
});

it("has no door for an operation that is only for modules", async () => {
  const hall = await openHall();
  expect(await hall.ask("seats.book", { name: "Asha" })).toMatchObject({
    refused: { message: 'There is no call "seats.book".' },
  });
});
