import { connect } from "@pakshi/module/added";
import { contract, job, operation } from "@pakshi/module/contract";
import { html, pageRoutes, show } from "@pakshi/module/pages";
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
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

const seat = { seat: Schema.Int };
const bookings = contract("school-bookings", {
  operations: {
    book: operation({
      says: "Book a seat.",
      input: seat,
      output: Schema.String,
      who: { visitor: true },
    }),
    print: operation({
      says: "Send a ticket to the print shop.",
      input: {},
      output: Schema.String,
      waits: true,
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
const confirmed = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  return (yield* readSeats(sql`SELECT seat FROM school_bookings_confirmed`)).map(
    ({ seat }) => seat,
  );
});
const bookingModule = defineModule(bookings, {
  migrations: [["CREATE TABLE school_bookings_confirmed (seat INTEGER PRIMARY KEY) STRICT"]],
  handlers: {
    book: Effect.fnUntraced(function* ({ seat }) {
      yield* (yield* Jobs).send(confirm, { seat });
      if ((yield* Call).actor !== "visitor")
        return yield* new Refusal({ code: "condition", message: "Book as a visitor." });
      return `${(yield* Site).address}/seats/${seat}`;
    }),
    print: () =>
      HttpClient.post("https://printer.example/tickets").pipe(
        Effect.match({
          onFailure: (error) => error.reason._tag,
          onSuccess: (response) => String(response.status),
        }),
      ),
    confirmed,
  },
  pages: pageRoutes([
    {
      method: "GET",
      path: "/pakshi/modules/school-bookings/seats",
      answer: Effect.fnUntraced(function* (visit) {
        const seats = yield* Effect.orDie(confirmed());
        const { address } = yield* Site;
        const { actor } = yield* Call;
        return yield* show(visit, {
          title: "Seats",
          body: html`<p>${seats.length} confirmed</p>
            ${actor === "visitor" && html`<a href="${address}/book">Book</a>`}`,
        });
      }),
    },
  ]),
  jobs: [
    doing(confirm, ({ seat }) =>
      Database.use(({ sql }) => sql`INSERT INTO school_bookings_confirmed VALUES (${seat})`),
    ),
  ],
});

const added = connect([bookingModule]);
const { modules } = adopt(added, []);
const openSchool = ({ preview = false } = {}) =>
  openModules({
    modules,
    layer: (storage) =>
      AddedModules.layer(added, { storage, address: "https://school.example", preview }),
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

it("confirms only bookings the installed module accepted for a visitor", async () => {
  const site = await openSchool();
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

it("shows visitors the confirmed seat count and a booking link on the installed page", async ({
  onTestFinished,
}) => {
  const site = await openSchool();
  const pages = modules[0]?.pages;
  assert.isDefined(pages);
  const web = HttpRouter.toWebHandler(
    pages.pipe(Layer.provideMerge(Layer.succeedContext(site.context))),
    { disableLogger: true },
  );
  onTestFinished(web.dispose);
  const call = site.asking<OperationsOf<typeof bookings>>();
  await call("school-bookings.book", { seat: 7 }, { actor: "visitor" });
  await site.settle();
  const response = await site.serve(web.handler)(
    new Request("https://school.example/pakshi/modules/school-bookings/seats"),
    { actor: "visitor" },
  );
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain("1 confirmed");
  expect(body).toContain("https://school.example/book");
});

it("lets an installed module send tickets to a printer only outside a hosted preview", async () => {
  const live = await openSchool();
  const preview = await openSchool({ preview: true });
  const print = (site: typeof live) => {
    const call = site.asking<OperationsOf<typeof bookings>>();
    return call("school-bookings.print", {});
  };
  expect(await print(live)).toBe("202");
  expect(await print(preview)).toBe("TransportError");
});
