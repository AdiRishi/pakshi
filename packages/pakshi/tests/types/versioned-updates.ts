import { type ChangesOf, defineSite, field, money, records, type RecordOf } from "pakshi";
import { expectTypeOf } from "vitest";

const lessons = field.blocks({
  types: {
    workshop: {
      days: field.select({ options: ["Monday", "Friday"], many: true }),
      fee: field.money({ currency: ["GBP"] }),
    },
    break: { minutes: field.number() },
  },
});

const site = defineSite({
  name: "Music school",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {
    bookings: records({
      fields: {
        venue: field.select({ options: ["Hall", "Garden"] }),
        deposit: field.money({ currency: "GBP" }),
        note: field.text({ private: true, optional: true }),
        guests: field.list({
          fields: {
            name: field.text(),
            plan: field.group({ fields: { lessons } }),
          },
        }),
      },
    }),
  },
});

const { bookings } = site.system.data;
declare const saved: RecordOf<typeof bookings>;
const { id, version, venue, guests } = saved;
const updated = await bookings.update(saved, { venue, guests });
expectTypeOf(updated).toEqualTypeOf<RecordOf<typeof bookings>>();
const workshops = [{ type: "workshop", days: ["Thursday"], fee: money(10, "EUR") }] as const;
const patch = { guests: [{ name: "Jo", plan: { lessons: workshops } }] };
const privateBooking = await bookings.update({ id, version }, patch, { withPrivate: true });
expectTypeOf(privateBooking.note).toEqualTypeOf<string | null>();
expectTypeOf<Parameters<typeof bookings.update>[0]>().toEqualTypeOf<string>();
expectTypeOf<ChangesOf<typeof bookings>["venue"]>().toEqualTypeOf<"Hall" | "Garden" | undefined>();

const options = { withPrivate: true, if: { version } };
// @ts-expect-error A second condition cannot replace the version the editor saw.
await bookings.update(saved, {}, options);
// @ts-expect-error The ID alone cannot stand in for a version.
await bookings.update({ id }, {});
// @ts-expect-error A fixed currency stays fixed even in a versioned edit.
await bookings.update(saved, { deposit: money(10, "EUR") });
// @ts-expect-error A replacement must include the guest's name.
await bookings.update(saved, { guests: [{ plan: { lessons: workshops } }] });
// @ts-expect-error An explicit condition on an ID does not widen the patch.
await bookings.update(id, patch, { if: { version } });

await site.system.batch(({ bookings }) => {
  bookings.update(saved, patch);
  bookings.update({ id, version }, { venue, guests });
  // @ts-expect-error Batch edits take exactly one condition.
  bookings.update(saved, {}, { if: { version } });
  // @ts-expect-error The batch ID overload also requires current choices.
  bookings.update(id, { venue });
});
