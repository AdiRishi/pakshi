import { data, defineSite, type Client } from "pakshi";
import {
  createClient,
  type RuntimeBinding,
  type StaffDecision,
  type StaffInvocation,
} from "pakshi/server";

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
      },
    }),
  },
});

const values = { places: 5, requestedDates: ["2032-05-14"] } as const;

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
  const saved = await site.data.journals.create({ key: "one", values: { title: "Tuesday" } });
  if (saved.status !== "saved") return null;
  return saved.record.values.note?.trim() ?? saved.record.values.title.trim();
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
  // @ts-expect-error Site code cannot update a booking.
  await bookings.update("walk-2", {});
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
