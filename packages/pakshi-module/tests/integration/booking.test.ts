import { connect } from "@pakshi/module/added";
import { contract, job, operation } from "@pakshi/module/contract";
import {
  Call,
  Database,
  defineModule,
  doing,
  Jobs,
  Refusal,
  rowsOf,
  Site,
} from "@pakshi/module/runtime";
import { siteFormat } from "@repo/definition";
import { AddedModules, adopt } from "@repo/kernel";
import type { OperationsOf } from "@repo/module/contract";
import { openModules } from "@repo/testing/modules";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

const seat = { seat: Schema.Int };
const bookings = contract("school-bookings", {
  operations: {
    book: operation({
      says: "Book a seat.",
      input: seat,
      output: Schema.String,
      who: { visitor: true },
    }),
    confirmed: operation({
      says: "List confirmed seats.",
      input: {},
      output: Schema.Array(Schema.Int),
      reads: true,
    }),
  },
});
const confirm = job("school-bookings.confirm", seat);
const readSeats = rowsOf(Schema.Struct(seat));
const bookingModule = defineModule(bookings, {
  migrations: [["CREATE TABLE school_bookings_confirmed (seat INTEGER PRIMARY KEY) STRICT"]],
  handlers: {
    book: Effect.fnUntraced(function* ({ seat }) {
      yield* (yield* Jobs).send(confirm, { seat });
      if ((yield* Call).actor !== "visitor")
        return yield* new Refusal({ code: "condition", message: "Book as a visitor." });
      return `${(yield* Site).address}/seats/${seat}`;
    }),
    confirmed: Effect.fnUntraced(function* () {
      const { sql } = yield* Database;
      return (yield* readSeats(sql`SELECT seat FROM school_bookings_confirmed`)).map(
        ({ seat }) => seat,
      );
    }),
  },
  jobs: [
    doing(confirm, ({ seat }) =>
      Database.use(({ sql }) => sql`INSERT INTO school_bookings_confirmed VALUES (${seat})`),
    ),
  ],
});

it("confirms only bookings the installed module accepted for a visitor", async () => {
  const added = connect([bookingModule]);
  const site = await openModules({
    modules: adopt(added, []).modules,
    layer: (storage) => AddedModules.layer(added, { storage, address: "https://school.example" }),
    definition: {
      format: siteFormat,
      name: "Ceramics school",
      timeZone: "Europe/London",
      languages: ["en"],
      collections: {},
      pages: {},
      secrets: [],
      handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
    },
  });
  const call = site.asking<OperationsOf<typeof bookings>>();
  await expect(call("school-bookings.book", { seat: 4 })).rejects.toMatchObject({
    code: "condition",
  });
  expect(await call("school-bookings.book", { seat: 5 }, { actor: "visitor" })).toBe(
    "https://school.example/seats/5",
  );
  expect(await call("school-bookings.confirmed", {})).toEqual([]);
  await site.settle();
  expect(await call("school-bookings.confirmed", {})).toEqual([5]);
});
