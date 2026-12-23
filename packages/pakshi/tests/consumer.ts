import {
  data,
  defineDiscount,
  defineSite,
  defineSiteModule,
  on,
  schedule,
  type Client,
} from "pakshi";
import {
  createClient,
  runDiscount,
  runJob,
  type DiscountInvocation,
  type JobInvocation,
  type RuntimeBinding,
  type StaffDecision,
  type StaffInvocation,
} from "pakshi/server";
import { defineWorkflow } from "pakshi/workflow";

const config = defineSite({
  modules: {
    data: data({
      collections: {
        bookings: {
          label: "Bookings",
          fields: { places: "integer", requestedDates: "dates" },
          managed: { confirmedDate: "date" },
        },
        journals: {
          label: "Journals",
          fields: {
            title: { type: "text", editable: true },
            note: { type: "text", optional: true, editable: true },
          },
        },
        repairs: {
          label: "Repairs",
          fields: {
            bike: { type: "text", key: "model" },
            visits: { type: "integer", editable: true },
            acknowledged: { type: "date", optional: true, editable: true },
          },
          managed: { estimate: { type: "integer", key: "price" } },
        },
      },
    }),
  },
});

const values = { places: 5, requestedDates: ["2032-05-14"] } as const;

const withCallbacks = defineSite(config, [
  on("checkout.paid", async ({ site, checkout, deliveryId, attempt }) => {
    if (!checkout.recipientId) return;
    await site.data.journals.createIfAbsent(checkout.id, { title: checkout.offer });
    // @ts-expect-error A handler must use the collection's inferred fields.
    await site.data.journals.createIfAbsent(deliveryId, { title: attempt });
  }),
  schedule({
    name: "weekly-report",
    cron: "0 9 * * MON",
    timezone: "Europe/London",
    async run(input) {
      const { site, scheduledAt, manual } = input;
      if (manual) await site.data.journals.list({ where: { title: scheduledAt } });
      // @ts-expect-error A schedule has no paid checkout.
      await site.data.journals.get(input.checkout.id);
    },
  }),
  defineDiscount("group", async ({ site, customerId, quantity }) => {
    if (customerId && quantity >= 10 && (await site.data.journals.get(customerId)))
      return { label: "Group", percentOff: 15 };
    return null;
  }),
  // @ts-expect-error Only declared event contracts can be subscribed to.
  on("checkout.payment", async () => {}),
  // @ts-expect-error A discount must be a proposal or null.
  defineDiscount("bad", async () => 15),
]);

export function worker(PAKSHI: RuntimeBinding<typeof withCallbacks>) {
  return {
    job: (input: JobInvocation) => runJob(withCallbacks, { PAKSHI }, input),
    discount: (input: DiscountInvocation) => runDiscount(withCallbacks, { PAKSHI }, input),
  };
}

export async function book(binding: RuntimeBinding<typeof config>, cookie: string) {
  const site: Client<typeof config> = createClient(config, binding, { cookie });
  const result = await site.data.bookings.create({ key: "walk-1", values });
  if (result.status !== "saved") return result.status;
  return result.record.values.places.toFixed();
}

export async function history(site: Client<typeof config>, cursor?: string) {
  const page = await site.data.bookings.list(cursor);
  if (!page) return null;
  return page.items.map(({ id, owner, version, createdAt, values }) => ({
    id,
    owner,
    version,
    created: new Date(createdAt),
    dates: values.requestedDates.join(", "),
    confirmed: values.confirmedDate?.slice(0, 10),
  }));
}

export async function journal(site: Client<typeof config>) {
  const saved = await site.data.journals.createIfAbsent("one", { title: "Tuesday" });
  if (saved.status !== "saved") return null;
  return saved.record.values.note?.trim() ?? saved.record.values.title.trim();
}

export async function acknowledge(
  site: Client<typeof config>,
  id: string,
  reviewed: string,
  day: string,
) {
  const { repairs } = site.data;
  const repair = await repairs.get(id);
  if (!repair || repair.values.estimate === undefined) return null;
  const result = await repairs.update(id, { ifVersion: reviewed, changes: { acknowledged: day } });
  if (result.status !== "saved") return result.status;
  return result.record.values.estimate?.toFixed();
}

export async function repairChanges(site: Client<typeof config>, id: string, ifVersion: string) {
  const { repairs } = site.data;
  await repairs.update(id, { ifVersion, changes: { acknowledged: null, visits: 3 } });
  const initial = { bike: "Tourer", visits: 1, estimate: 150 };
  // @ts-expect-error Creating a missing record still cannot set a staff estimate.
  await repairs.createIfAbsent("first", initial);
  const repriced = { acknowledged: "2032-05-14", estimate: 150 };
  // @ts-expect-error Visitors cannot include a staff field alongside an allowed change.
  await repairs.update(id, { ifVersion, changes: repriced });
  const reassigned = { ifVersion, changes: { visits: 1 }, owner: "other" };
  // @ts-expect-error The visitor cannot reassign a repair to someone else.
  await repairs.update(id, reassigned);
  // @ts-expect-error The caller must submit the version the rider saw.
  await repairs.update(id, { changes: { visits: 1 } });
  // @ts-expect-error A patch must include a change.
  await repairs.update(id, { ifVersion, changes: {} });
  // @ts-expect-error A bike is set at creation and has no visitor edit permission.
  await repairs.update(id, { ifVersion, changes: { bike: "Other" } });
  // @ts-expect-error A required field cannot be cleared.
  await repairs.update(id, { ifVersion, changes: { visits: null } });
  // @ts-expect-error An ISO date is a string.
  await repairs.update(id, { ifVersion, changes: { acknowledged: new Date() } });
}

export async function estimates(site: Client<typeof config>) {
  const { repairs, bookings } = site.data;
  const query = {
    where: { bike: "Tourer", estimate: { gt: 0, lte: 200 }, acknowledged: null },
    orderBy: { estimate: "desc", bike: "asc" },
    limit: 10,
  } as const;
  const page = await repairs.list(query);
  if (page?.nextCursor) await repairs.list({ ...query, cursor: page.nextCursor });
  await bookings.list({ where: { requestedDates: ["2032-05-14"] } });
  return page?.items.map(({ values }) => values.estimate?.toFixed());
}

export async function rejectInvalidQueries(site: Client<typeof config>) {
  const { repairs, bookings } = site.data;
  // @ts-expect-error The caller cannot select another owner.
  await repairs.list({ owner: "other" });
  // @ts-expect-error A storage key is not a filter name.
  await repairs.list({ where: { price: 10 } });
  // @ts-expect-error Estimates use numeric bounds.
  await repairs.list({ where: { estimate: { gte: "10" } } });
  // @ts-expect-error A range needs a bound.
  await repairs.list({ where: { estimate: {} } });
  // @ts-expect-error A required field cannot be missing.
  await repairs.list({ where: { bike: null } });
  // @ts-expect-error Date lists only support equality.
  await bookings.list({ where: { requestedDates: { gte: ["2032-05-14"] } } });
  // @ts-expect-error A date list is not a scalar sort key.
  await bookings.list({ orderBy: { requestedDates: "asc" } });
  // @ts-expect-error Ordering uses declared fields.
  await repairs.list({ orderBy: { price: "asc" } });
  // @ts-expect-error Only ascending and descending directions are supported.
  await repairs.list({ orderBy: { visits: "up" } });
}

export async function staffAction(input: StaffInvocation): Promise<StaffDecision> {
  if (input.actor.owner && input.operation === "apply")
    return { status: "update", changes: { confirmedDate: input.value } };
  return { status: "forbidden" };
}

export async function rejectInvalidCalls(site: Client<typeof config>) {
  const { journals } = site.data;
  // @ts-expect-error Editable fields are still required unless declared optional.
  await journals.create({ key: "one", values: {} });
  // @ts-expect-error The note is text when provided.
  await journals.create({ key: "one", values: { title: "Walk", note: 12 } });
  const { bookings } = site.data;
  const attempt = { key: "walk-2", values };
  const impersonated = { ...attempt, owner: "another-visitor" };
  // @ts-expect-error The Runtime chooses the owner from the session.
  await bookings.create(impersonated);
  const confirmed = { ...values, confirmedDate: "2032-05-14" };
  // @ts-expect-error Only a staff action can set the confirmation date.
  await bookings.create({ ...attempt, values: confirmed });
  // @ts-expect-error Every booking must specify requested dates.
  await bookings.create({ ...attempt, values: { places: 2 } });
  // @ts-expect-error A date list contains ISO days.
  await bookings.create({ ...attempt, values: { places: 2, requestedDates: [new Date()] } });
  // @ts-expect-error None of the booking fields allow visitor edits.
  await bookings.update("walk-2", { ifVersion: "v1", changes: { places: 6 } });
  // @ts-expect-error An undeclared collection has no client.
  await site.data.members.list();
  const page = await bookings.list();
  // @ts-expect-error Signed-out visitors have no page.
  for (const booking of page.items) {
    // @ts-expect-error A booking may still be awaiting confirmation.
    booking.values.confirmedDate.slice(0, 10);
    // @ts-expect-error Date lists are read only.
    booking.values.requestedDates.push("2032-05-15");
  }
}

export async function sharedOptions(binding: RuntimeBinding<typeof config>, optional: boolean) {
  const settings = { optional };
  const fields = { title: "text", note: { type: "text", ...settings } } as const;
  const site = defineSite({
    modules: { data: data({ collections: { pages: { label: "Pages", fields } } }) },
  });
  const { pages } = createClient(site, binding).data;
  // @ts-expect-error A new record needs a note when the setting is false.
  await pages.createIfAbsent("first", { title: "Walks" });
  // @ts-expect-error A null filter needs a field that is always optional.
  await pages.list({ where: { note: null } });
  const page = await pages.get("first");
  if (!page) return;
  // @ts-expect-error An older record may omit the note when the setting is true.
  page.values.note.trim();
  return page.values.note?.trim() ?? page.values.title.trim();
}

const bookings = defineSiteModule({
  name: "bookings",
  version: "1.0.0",
  options: {},
  client: (invoke) => ({
    offer: async (id: string, hours: number) => (await invoke("offer", { id, hours })) === true,
  }),
});

export const offer = defineWorkflow({
  site: { modules: { bookings } },
  input: {
    parse(value) {
      if (value !== "booking-8") throw new Error("Unknown booking ID.");
      return { bookingId: value };
    },
  },
  async run({ input, step, site }) {
    const decision = await step.waitForEvent<{ hours: number }>("Approve", {
      type: "staff-decision",
      timeout: "7 days",
    });
    // @ts-expect-error Only configured modules are available in workflow code.
    await site.billing.send();
    // @ts-expect-error The step payload has no booking ID.
    decision.payload.bookingId.trim();
    // @ts-expect-error The input schema determines the typed booking ID.
    input.bookingId.toFixed();
    await step.do("Send offer", () => site.bookings.offer(input.bookingId, decision.payload.hours));
  },
});
