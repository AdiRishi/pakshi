import { connect } from "@pakshi/module/added";
import { contract, job, operation } from "@pakshi/module/contract";
import { accounts } from "@pakshi/module/contracts";
import { html, pageRoutes, show } from "@pakshi/module/pages";
import {
  answerTo,
  Call,
  Database,
  defineModule,
  doing,
  Jobs,
  Refusal,
  rowsOf,
  Site,
} from "@pakshi/module/runtime";
import { accountsModule } from "@repo/accounts/runtime";
import { siteFormat } from "@repo/definition";
import { hour } from "@repo/definition/time";
import { Email } from "@repo/email";
import { pretendEmail, type Written } from "@repo/email/pretend";
import { filesModule } from "@repo/files/runtime";
import { AddedModules, adopt, attentionModule, problemsModule } from "@repo/kernel";
import type { attention } from "@repo/kernel/contract";
import type { OperationsOf } from "@repo/module/contract";
import { Jobs as RuntimeJobs, type Staff } from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

import { people } from "../support/people.ts";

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
      input: { ticket: Schema.String },
      output: Schema.String,
      waits: true,
    }),
    reserved: operation({
      says: "List all reserved seats, including those waiting for confirmation.",
      input: {},
      output: Schema.Array(Schema.Int),
      reads: true,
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
const cancel = job("school-bookings.cancel", seat);
const readSeats = rowsOf(Schema.Struct(seat));
const confirmed = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  return (yield* readSeats(sql`SELECT seat FROM school_bookings_confirmed ORDER BY seat`)).map(
    ({ seat }) => seat,
  );
});
const bookingModule = defineModule(bookings, {
  migrations: [
    [
      "CREATE TABLE school_bookings_reserved (seat INTEGER PRIMARY KEY) STRICT",
      "CREATE TABLE school_bookings_confirmed (seat INTEGER PRIMARY KEY) STRICT",
    ],
  ],
  handlers: {
    book: Effect.fnUntraced(function* ({ seat }) {
      const { sql } = yield* Database;
      yield* sql`INSERT INTO school_bookings_reserved VALUES (${seat})`;
      yield* (yield* Jobs).send(confirm, { seat });
      if ((yield* Call).actor !== "visitor")
        return yield* new Refusal({ code: "condition", message: "Book as a visitor." });
      return `${(yield* Site).address}/seats/${seat}`;
    }),
    print: ({ ticket }) =>
      HttpClient.post("https://printer.example/tickets", { headers: { "X-Ticket": ticket } }).pipe(
        Effect.match({
          onFailure: (error) => error.reason._tag,
          onSuccess: (response) => String(response.status),
        }),
      ),
    reserved: Effect.fnUntraced(function* () {
      const { sql } = yield* Database;
      return (yield* readSeats(sql`SELECT seat FROM school_bookings_reserved ORDER BY seat`)).map(
        ({ seat }) => seat,
      );
    }),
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
    doing(cancel, ({ seat }) =>
      Database.use(({ sql }) => sql`DELETE FROM school_bookings_confirmed WHERE seat = ${seat}`),
    ),
  ],
  explainJob: (name) =>
    name === confirm._tag
      ? { needs: "settings.edit", title: "Booking not confirmed", isQuiet: true }
      : { needs: "settings.edit", title: "Booking not cancelled", isQuiet: undefined },
});

const added = connect([bookingModule]);
const { modules } = adopt(added, []);
const mira = {
  id: "mira",
  name: "Mira",
  email: "mira@school.example",
  language: "en",
  hasAuthenticator: true,
  passedSecondStep: true,
} as const;
const school = {
  format: siteFormat,
  name: "Ceramics school",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
} as const;
const openSchool = ({ preview = false } = {}) =>
  openModules({
    modules,
    layer: (storage) =>
      AddedModules.layer(added, { storage, address: "https://school.example", preview }),
    definition: school,
  });

it("keeps only accepted reservations and confirms them after a site release", async () => {
  const site = await openSchool();
  const call = site.asking<OperationsOf<typeof bookings>>();
  await expect(call("school-bookings.book", { seat: 4 })).rejects.toMatchObject({
    code: "condition",
  });
  expect(await call("school-bookings.book", { seat: 5 }, { actor: "visitor" })).toBe(
    "https://school.example/seats/5",
  );
  expect(await call("school-bookings.reserved", {})).toEqual([5]);
  expect(await call("school-bookings.confirmed", {})).toEqual([]);
  await site.release({ ...school, name: "Evening ceramics" });
  await site.settle();
  expect(await call("school-bookings.confirmed", {})).toEqual([5]);
});

async function openInbox(installed: ReturnType<typeof connect>, staff: Staff) {
  const { modules } = adopt(installed, []);
  const clock = { now: Date.now() };
  const emails: Written[] = [];
  const problems = problemsModule(modules, (kind, factsFor, once) =>
    Email.use(({ tellStaff }) =>
      tellStaff(kind, () => factsFor(staff), { to: staff.email, once, secret: false }),
    ),
  );
  const site = await openModules({
    clock,
    modules: [...modules, attentionModule(modules), problems],
    layer: (storage) =>
      Layer.merge(
        AddedModules.layer(installed, { storage, address: "https://school.example" }),
        pretendEmail((email) => emails.push(email)),
      ),
    definition: { ...school, email: { from: "hello@school.example" } },
  });
  return { site, emails, clock };
}

it("shows booking counts and reminders only under the staff member's directory assignment", async () => {
  const item = {
    directory: "schools",
    needs: "bookings.edit",
    opens: { place: "collection", collection: "bookings" },
    count: 2,
  } as const;
  const installed = connect([
    defineModule(contract("school-desk", { operations: {} }), {
      migrations: [],
      handlers: {},
      waits: Effect.succeed([
        { ...item, title: "Bookings", oldest: null, newest: null, isNamed: true },
      ]),
      attention: Effect.succeed([
        { ...item, section: "problem", title: "Check the pottery class", at: Date.now(), by: null },
      ] as const),
    }),
  ]);
  const staff: Staff = { ...mira, permissions: ["bookings.edit"] };
  const { site, emails } = await openInbox(installed, staff);
  const ask = site.asking<OperationsOf<typeof attention>>({ staff });
  const assignment = {
    directory: "schools",
    role: "tutor",
    permissions: staff.permissions,
    revision: "1",
    all: true,
  };
  const tutor = { staff: { ...mira, permissions: [], assignments: [assignment] } };
  expect(await ask("attention.waiting", {}, tutor)).toMatchObject([
    { title: "Bookings", count: 2 },
  ]);
  expect(await ask("attention.list", {}, tutor)).toMatchObject([
    { title: "Check the pottery class" },
  ]);
  expect(await ask("attention.waiting", {})).toEqual([]);
  expect(await ask("attention.list", {})).toEqual([]);
  await site.runJob("problems.tell", {});
  expect(emails).toEqual([]);
});

it("emails staff about a second kind of booking problem on the same day", async () => {
  const problem = {
    section: "problem",
    needs: "settings.edit",
    opens: null,
    count: null,
    by: null,
  } as const;
  let current = { kind: "printer", title: "Printer offline", at: Date.now() };
  const installed = connect([
    defineModule(contract("school-desk", { operations: {} }), {
      migrations: [],
      handlers: {},
      attention: Effect.sync(() => [{ ...problem, ...current }]),
    }),
  ]);
  const { site, emails, clock } = await openInbox(installed, {
    ...mira,
    permissions: ["settings.edit"],
  });
  await site.runJob("problems.tell", {});
  expect(emails[0]?.text).toContain("Printer offline");
  clock.now += 2 * hour;
  current = { kind: "capacity", title: "Class overbooked", at: clock.now };
  await site.runJob("problems.tell", {});
  expect(emails[1]?.text).toContain("Class overbooked");
});

it("shows both booking failures in Studio but leaves the quiet one out of the email", async () => {
  const staff: Staff = { ...mira, permissions: ["settings.edit"] };
  const { site, emails } = await openInbox(added, staff);
  const failed = { key: "5", error: "Offline", says: null, canRunAgain: true };
  await site.during(
    RuntimeJobs.use(({ giveUp }) =>
      Effect.andThen(giveUp(confirm, { seat: 5 }, failed), giveUp(cancel, { seat: 5 }, failed)),
    ),
  );

  const ask = site.asking<OperationsOf<typeof attention>>({ staff });
  const items = await ask("attention.list", {});
  expect(items.map(({ title }) => title).sort()).toEqual([
    "Booking not cancelled",
    "Booking not confirmed",
  ]);
  await site.runJob("problems.tell", {});
  expect(emails).toMatchObject([
    { to: staff.email, text: expect.stringContaining("Booking not cancelled") },
  ]);
  expect(emails[0]?.text).not.toContain("Booking not confirmed");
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
  const batch = crypto.randomUUID();
  const print = (site: typeof live, seat: number) => {
    const call = site.asking<OperationsOf<typeof bookings>>();
    return call("school-bookings.print", { ticket: `${batch}/seat-${seat}` });
  };
  expect(await print(live, 5)).toBe("202");
  const blocked = await print(preview, 6);
  const tickets = await env.FILES.list({ prefix: batch });
  expect(tickets.objects.map(({ key }) => key)).toEqual([`${batch}/seat-5`]);
  expect(blocked).toBe("TransportError");
});

it("requires both installed modules' permissions before changing a student's sign-in address", async () => {
  const seats = answerTo(accounts, "opens", () =>
    Effect.succeed([{ label: "Booked seats", needs: "orders.read" as const }]),
  );
  const fees = answerTo(accounts, "opens", () =>
    Effect.succeed([{ label: "Fees", needs: "payments.read" as const }]),
  );
  const schoolAddress = answerTo(accounts, "readdressed", ({ now }) =>
    now?.endsWith("@school.example")
      ? Effect.void
      : Effect.fail(new Refusal({ code: "condition", message: "Use a school address." })),
  );
  const parts = { migrations: [], handlers: {} };
  const register = contract("school-register", { operations: {} });
  const billing = contract("school-billing", { operations: {} });
  const installed = connect([
    defineModule(register, { ...parts, answers: [seats, schoolAddress] }),
    defineModule(billing, { ...parts, answers: [fees] }),
  ]);
  const adopted = adopt(installed, ["accounts", "files"]);
  const site = await openModules({
    modules: [accountsModule, filesModule, ...adopted.modules],
    layer: (storage) =>
      Layer.merge(
        people(storage, {}),
        AddedModules.layer(installed, { storage, address: "https://school.example" }),
      ),
    definition: {
      ...school,
      accounts: { join: "anyone", signInWith: ["email"], fields: {} },
      email: { from: "hello@school.example" },
    },
  });
  const call = site.asking<OperationsOf<typeof accounts>>();
  const { id } = await call("accounts.add", {
    person: { email: "asha@school.example" },
    invite: null,
  });
  const { version } = await call("accounts.open", { id });
  const change = (permissions: Staff["permissions"], email = "asha.rao@school.example") =>
    call(
      "accounts.change_address",
      { id, version, email },
      {
        staff: {
          ...mira,
          permissions: ["people.edit", "people.read", ...permissions],
        },
      },
    );
  await expect(change(["orders.read"])).rejects.toMatchObject({ code: "not_allowed" });
  await expect(change(["payments.read"])).rejects.toMatchObject({ code: "not_allowed" });
  await expect(change(["orders.read", "payments.read"], "asha@home.example")).rejects.toMatchObject(
    { code: "condition" },
  );
  expect(await call("accounts.open", { id })).toMatchObject({ email: "asha@school.example" });
  expect(await change(["orders.read", "payments.read"])).toMatchObject({
    email: "asha.rao@school.example",
  });
});
