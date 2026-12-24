import {
  action,
  boolean,
  collection,
  date,
  datetime,
  defineDiscount,
  defineSite,
  defineSiteModule,
  integer,
  list,
  money,
  on,
  reference,
  schedule,
  select,
  text,
  workflow,
  type Client,
} from "pakshi";
import {
  createClient,
  issueGuest,
  runSiteCall,
  type RuntimeBinding,
  type SiteCall,
} from "pakshi/server";
import { defineWorkflow } from "pakshi/workflow";

const places = defineSiteModule({
  id: "reservations",
  runtime: "@example/reservations/runtime",
  options: { capacity: 12 },
  client: (connection) => ({
    reserve: (reference: string) =>
      connection.invoke<"reserved" | "full">("reserve", { reference }),
  }),
});

const config = defineSite(
  {
    collections: {
      dentists: collection({ fields: { name: text({ required: true }) } }),
      slots: collection({
        fields: {
          dentist: reference("dentists", { required: true }),
          startsAt: datetime({ required: true }),
          free: integer({ required: true }),
        },
        indexes: [["dentist", "startsAt"]],
        unique: [["dentist", "startsAt"], { fields: ["dentist"], when: { free: 0 } }],
      }),
      steps: collection({
        fields: {
          dentist: reference("dentists", { required: true }),
          at: datetime({ required: true }),
          booking: reference("bookings", { required: true }),
        },
        unique: [["dentist", "at"]],
      }),
      bookings: collection({
        label: "Bookings",
        fields: {
          patient: text({ required: true }),
          slot: reference("slots"),
          status: select(["booked", "cancelled"], { required: true, default: "booked" }),
          offered: list(date()),
          confirmed: date({ readOnly: true }),
          price: money({ currency: "GBP" }),
        },
        unique: [{ fields: ["slot"], when: { status: { booked: true, cancelled: false } } }],
      }),
    },
    modules: { places },
    workflows: { reminder: workflow<{ booking: string }, { reply: { coming: boolean } }>() },
  },
  [
    on("visitor.deleted", async ({ visitor, site }) => {
      const { items } = await site.data.bookings.list({ where: { patient: visitor.id } });
      for (const { id } of items) await site.data.bookings.delete(id);
    }),
    // @ts-expect-error Each event carries its own details.
    on("visitor.deleted", ({ checkout }) => console.log(checkout)),
    // @ts-expect-error Only events that Pakshi sends are accepted.
    on("visitor.created", () => {}),
    on("checkout.paid", async ({ checkout, site }) => {
      await site.data.bookings.createIfAbsent(checkout.id, { patient: "Asha" });
      for (const item of checkout.items) {
        const sold: string = "offer" in item ? item.offer : item.variantId;
        // @ts-expect-error An item is either an offer or a product, so check which first.
        if (item.offer === sold) return;
      }
    }),
    schedule({
      name: "weekly",
      cron: "0 9 * * MON",
      timeZone: "Europe/London",
      async run({ site, scheduledAt }) {
        await site.data.slots.count({ startsAt: { gte: scheduledAt } });
      },
    }),
    defineDiscount("cards", ({ quantity }) =>
      quantity >= 3 ? { label: "Three or more", percentOff: 15 } : null,
    ),
    action("bookings", "book", {
      label: "Book",
      record: false,
      input: {
        patient: text({ required: true }),
        day: date({ required: true, default: "2027-01-04" }),
      },
      async run({ site, input, key, ...rest }) {
        // @ts-expect-error This action does not start from a record.
        console.log(rest.record);
        const day: string = input.day;
        await site.data.bookings.createIfAbsent(key, { patient: input.patient, confirmed: day });
      },
    }),
    action("bookings", "confirm", {
      label: "Confirm a date",
      when: { status: { booked: true, cancelled: false } },
      input: { date: date({ required: true }), note: text() },
      async run({ site, staff, record, input }) {
        if (!record.offered?.includes(input.date))
          return { status: "refused", message: `${record.patient} did not offer ${input.date}.` };
        await site.data.bookings.update(record.id, {
          ifVersion: record.version,
          changes: { confirmed: input.date },
        });
        return { status: "done", message: `Confirmed by ${staff.email ?? staff.id}` };
      },
    }),
    action("bookings", "remind", {
      label: "Send a reminder",
      // @ts-expect-error Say for every option whether it counts.
      when: { status: { booked: true } },
      run() {},
    }),
    action("bookings", "ask", {
      label: "Ask",
      // @ts-expect-error The collection has no such field.
      when: { state: { booked: true, cancelled: false } },
      run() {},
    }),
    action("bookings", "price", {
      label: "Send the price",
      // @ts-expect-error A booking can lack a price, and the condition would miss it.
      when: { price: 4000 },
      run() {},
    }),
    action("bookings", "import", {
      label: "Import",
      record: false,
      // @ts-expect-error There is no record to compare.
      when: { status: { booked: true, cancelled: false } },
      run() {},
    }),
  ],
);

type Site = Client<typeof config>;

collection({ fields: { at: date() }, orderBy: { at: "asc" } });
// @ts-expect-error The collection has no such field.
collection({ fields: { at: date() }, orderBy: { day: "asc" } });
// @ts-expect-error Staff see entries in the order of their last change.
collection({ publishing: true, fields: { at: date() }, orderBy: { at: "asc" } });

defineSite({
  collections: {
    days: collection({ fields: { at: date({ required: true }) } }),
    holds: collection({ internal: true, fields: { day: reference("days") } }),
    // @ts-expect-error Staff see this collection, so it cannot point at an internal one.
    guests: collection({ fields: { hold: reference("holds") } }),
  },
});

export async function book(site: Site, slotId: string, patient: string) {
  const slot = await site.data.slots.get(slotId, { include: { dentist: true } });
  if (!slot) return "missing";
  const batch = site.data.batch();
  batch.slots.increment(slot.id, { by: { free: -1 }, if: { free: { gte: 1 } } });
  const id: string = batch.bookings.create({
    patient,
    slot: slot.id,
    price: undefined,
  });
  const result = await batch.commit();
  if (result.status === "duplicate") return result.fields.join();
  const time: number = slot.startsAt.getTime() + slot.createdAt.getTime();
  return { id, time, dentist: slot.dentist.name.toUpperCase(), dentistId: slot.dentistId.trim() };
}

export async function read(site: Site) {
  const page = await site.data.bookings.list({
    where: { status: { in: ["booked"] }, confirmed: null, createdAt: { gte: new Date() } },
    orderBy: { createdAt: "desc" },
    include: { slot: true },
    limit: 10,
  });
  for (const booking of page.items) {
    const status: "booked" | "cancelled" = booking.status;
    const slotId: string | null = booking.slotId;
    const day: string | undefined = booking.offered?.[0];
    const free: number | undefined = booking.slot?.free;
    console.log(status, slotId, day, free);
    // @ts-expect-error An optional field can be missing.
    booking.confirmed.trim();
  }
  const query = { where: { status: "booked" }, orderBy: { createdAt: "asc" } } as const;
  for await (const { slot } of site.data.bookings.all({ ...query, include: { slot: true } }))
    console.log(slot?.startsAt.getTime());
  // @ts-expect-error A reference is not expanded by default.
  for await (const { slot } of site.data.bookings.all(query)) console.log(slot);
  // @ts-expect-error It reads every page, so there is no limit to choose.
  site.data.bookings.all({ limit: 10 });
  const run = await site.workflows.reminder.start("one", { booking: "one" });
  await site.workflows.reminder.signal(run.id, "reply", { coming: true });
  const reserved: "reserved" | "full" = await site.places.reserve("asha");
  return reserved;
}

/** A site without modules still gets a typed client in its own jobs. */
const texting = defineSite(
  {
    settings: { SMS_KEY: "text", SMS_URL: "url", SMS_LIMIT: "integer", SMS_ON: "boolean" },
    collections: { texts: collection({ fields: { sent: integer({ required: true }) } }) },
  },
  [
    schedule({
      name: "texts",
      cron: "0 9 * * *",
      timeZone: "Europe/London",
      async run({ site }) {
        const limit: number = site.settings.SMS_LIMIT;
        await site.data.texts.create({ sent: limit });
      },
    }),
  ],
);

export function remind({ settings }: Client<typeof texting>, site: Site) {
  const key: string = settings.SMS_KEY;
  const url: string = settings.SMS_URL;
  const limit: number = settings.SMS_LIMIT;
  const on: boolean = settings.SMS_ON;
  // @ts-expect-error A misspelled setting does not exist.
  console.log(settings.SMS_KYE);
  // @ts-expect-error This site declares no settings.
  console.log(site.settings.SMS_KEY);
  // @ts-expect-error Only the four types are accepted.
  defineSite({ settings: { SMS_KEY: "secret" } });
  return { key, url, limit, on };
}

/** Code that the configuration imports gets its type from the definition, not from the result. */
const definition = {
  collections: { texts: collection({ fields: { sent: integer({ required: true }) } }) },
  modules: { places },
  workflows: { report: workflow<{ sent: number }>() },
};

async function count(site: Client<typeof definition>) {
  const sent: number = await site.data.texts.count();
  const reserved: "reserved" | "full" = await site.places.reserve("asha");
  await site.workflows.report.start(reserved, { sent });
  // @ts-expect-error This definition has no such collection.
  await site.data.bookings.count();
}

export const counting = defineSite(definition, [
  action("texts", "count", { label: "Count", run: ({ site }) => count(site) }),
]);

const literal = { settings: { SMS_ON: "boolean", SMS_LIMIT: "integer" } } as const;
export const texts = ({ settings }: Client<typeof literal>): boolean => settings.SMS_ON;
defineSite(literal);

const widened = { settings: { SMS_ON: "boolean" } };
// @ts-expect-error Without `as const`, TypeScript forgets the type of a setting.
export const unknown = ({ settings }: Client<typeof widened>): boolean => settings.SMS_ON;
// @ts-expect-error The same mistake where the site is defined.
defineSite(widened);

/** The recipe in the docs for appointments of different lengths. */
export async function reserve(site: Site, dentist: string, startsAt: Date, minutes: number) {
  const batch = site.data.batch();
  const booking = batch.bookings.create({ patient: "Asha" });
  for (let passed = 0; passed < minutes; passed += 15)
    batch.steps.create({ dentist, booking, at: new Date(startsAt.getTime() + passed * 60_000) });
  return (await batch.commit()).status;
}

export async function search(site: Site) {
  await site.data.bookings.list({
    where: { patient: { contains: "ash" }, offered: { empty: true } },
  });
  // @ts-expect-error Only text can contain text.
  await site.data.bookings.list({ where: { confirmed: { contains: "2027" } } });
  // @ts-expect-error A list can only be checked for being empty.
  await site.data.bookings.list({ where: { offered: "2027-01-04" } });
}

export async function rejectMistakes(site: Site) {
  // @ts-expect-error A new record needs every required field.
  await site.data.bookings.create({ status: "booked" });
  // @ts-expect-error Only declared choices are accepted.
  await site.data.bookings.create({ patient: "Asha", status: "maybe" });
  // @ts-expect-error A misspelled filter must not match everything.
  await site.data.bookings.list({ where: { patent: "Asha" } });
  // @ts-expect-error An empty comparison would match everything.
  await site.data.slots.list({ where: { free: {} } });
  // @ts-expect-error A required field cannot be cleared.
  await site.data.bookings.update("one", { changes: { patient: null } });
  await site.data.bookings.update("one", { changes: { confirmed: null } });
  // @ts-expect-error Only numbers can be incremented.
  await site.data.bookings.increment("one", { by: { patient: 1 } });
  // @ts-expect-error Only references can be included.
  await site.data.bookings.list({ include: { patient: true } });
  const plain = await site.data.bookings.get("one");
  // @ts-expect-error A reference is not expanded unless the query asks.
  plain?.slot.startsAt.getTime();
  // @ts-expect-error The run needs the workflow's own input.
  await site.workflows.reminder.start("one", { bookingId: "one" });
}

// @ts-expect-error A rule must name the collection's own fields.
collection({ fields: { name: text() }, unique: [["email"]] });

const visit = {
  patient: text(),
  paid: boolean({ required: true }),
  status: select(["booked", "arrived", "cancelled"], { required: true }),
};
const counted = { booked: true, cancelled: false };
collection({ fields: visit, unique: [{ fields: ["patient"], when: { paid: true } }] });
// @ts-expect-error A status that is added later has to be decided too.
collection({ fields: visit, unique: [{ fields: ["patient"], when: { status: counted } }] });
// @ts-expect-error A record without a patient would escape the rule.
collection({ fields: visit, unique: [{ fields: ["patient"], when: { patient: "Asha" } }] });

// @ts-expect-error A default must be one of the choices.
select(["booked", "cancelled"], { default: "arrived" });
// @ts-expect-error A default has the type of its field.
integer({ default: "one" });

defineSite({
  modules: { places },
  // @ts-expect-error A reference must name a collection on this site.
  collections: { bookings: collection({ fields: { slot: reference("slot") } }) },
});

export default defineWorkflow({
  site: config,
  input: { parse: (value) => ({ booking: JSON.stringify(value) }) },
  async run({ input, step, site }) {
    return step.do("Read the booking", async () => {
      const booking = await site.data.bookings.get(input.booking);
      return booking ? booking.patient : null;
    });
  },
});

export class Worker {
  readonly env: { readonly PAKSHI: RuntimeBinding };

  constructor(env: { readonly PAKSHI: RuntimeBinding }) {
    this.env = env;
  }

  pakshi(call: SiteCall) {
    return runSiteCall(config, this.env, call);
  }

  async fetch(cookie: string) {
    const guest = await issueGuest(this.env.PAKSHI);
    const site: Site = createClient(config, this.env, { cookie, guest });
    return site.data.bookings.count();
  }
}
