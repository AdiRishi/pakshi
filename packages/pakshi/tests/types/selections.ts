import { action, content, currentOption, defineSite, field, records, type RecordOf } from "pakshi";
import { expectTypeOf } from "vitest";

const venues = ["Hall", "Garden"] as const;
const venue = field.select({ options: venues });
const sessions = field.select({ options: ["Morning", "Evening"], many: true });
const site = defineSite({
  name: "Music school",
  timeZone: "Europe/London",
  languages: ["en"],
  accounts: { join: "anyone" },
  email: { from: "desk@school.example" },
  data: {
    classes: content({
      fields: {
        venue,
        timetable: field.blocks({ types: { lesson: { venue, sessions } } }),
      },
    }),
    bookings: records({
      fields: {
        classId: field.reference({ to: "classes" }),
        venue,
        sessions,
        places: field.number(),
        guests: field.list({
          fields: { preferred: field.select({ options: venues, optional: true }) },
        }),
      },
      unique: [["classId", "venue"]],
      capacity: { max: 50, per: ["venue"], where: "all" },
    }),
  },
  events: { "lesson.moved": { venue } },
});

const account = await site.accounts.current();
if (account) expectTypeOf(account.language).toEqualTypeOf<string | null>();
const pupil = await site.system.accounts.get({ email: "mira@school.example" });
if (pupil) expectTypeOf(pupil.language).toEqualTypeOf<string | null>();
// @ts-expect-error An earlier preference can survive, but a new one must be offered.
await site.accounts.save({ language: "fr" });

const { bookings, classes } = site.system.data;
const saved = await bookings.create({
  classId: "cello",
  venue: "Hall",
  sessions: ["Morning"],
  places: 1,
  guests: [],
});
expectTypeOf(saved.venue).toEqualTypeOf<string>();
expectTypeOf(saved.sessions).toEqualTypeOf<readonly string[]>();
expectTypeOf<RecordOf<typeof bookings>["guests"][number]["preferred"]>().toEqualTypeOf<
  string | null
>();
const addresses = { Hall: "Park Lane", Garden: "Mill Road" };
// @ts-expect-error The booking may predate the current venues.
expectTypeOf(addresses[saved.venue]).toEqualTypeOf<string>();
const current = currentOption(venues, saved.venue);
if (current !== undefined) expectTypeOf(addresses[current]).toEqualTypeOf<string>();
declare const fromFile: readonly string[];
expectTypeOf(currentOption(fromFile, saved.venue)).toEqualTypeOf<string | undefined>();

const key = { classId: "cello", venue: "Pier" } as const;
const previous = await bookings.get(key, { include: { class: true } });
expectTypeOf(previous?.class?.venue).toEqualTypeOf<string | undefined>();
await bookings.left({ venue: "Pier" });
const groups = await bookings.sum("places", {
  where: {
    sessions: { has: "Lunch" },
    or: [{ venue: { in: ["Pier"] } }, { class: { venue: "Pier" } }],
  },
  by: ["venue"],
});
expectTypeOf(groups).items.toHaveProperty("venue").toEqualTypeOf<string>();
await bookings.update(saved.id, { places: 2 }, { if: { venue: "Pier" } });
// @ts-expect-error An upsert can assign a venue to a new booking.
await bookings.upsert(key, { sessions: ["Morning"], guests: [], places: 2 });
// @ts-expect-error A saved session is not necessarily available today.
await bookings.update(saved.id, { sessions: saved.sessions });
// @ts-expect-error Defaults must be available on new records.
field.select({ options: venues, default: "Pier" });
records({
  fields: { venue },
  // @ts-expect-error The rule must use one of the listed choices.
  todo: { venue: "Pier" },
});

const draft = await classes.drafts.create({ venue: "Garden" });
expectTypeOf(draft.venue).toEqualTypeOf<string | null>();
expectTypeOf(draft.timetable?.[0]?.sessions).toEqualTypeOf<readonly string[] | undefined>();
action({
  input: { venue },
  run: ({ input }) => addresses[input.venue],
});
site.action("bookings", "move", {
  label: "Move booking",
  needs: "bookings.edit",
  when: { venue: "Pier" },
  input: { destination: field.group({ fields: { venue } }) },
  run({ input, record }) {
    expectTypeOf(record.venue).toEqualTypeOf<string>();
    return addresses[input.destination.venue];
  },
});
site.report("attendance", {
  label: "Attendance",
  needs: "bookings.read",
  columns: { venue, places: field.number() },
  rows: async () => (await bookings.all()).map(({ venue, places }) => ({ venue, places })),
});
site.on("lesson.moved", {
  name: "Notify guests",
  run({ venue }) {
    expectTypeOf(venue).toEqualTypeOf<string>();
  },
});
// @ts-expect-error A new event must use a current venue.
await site.emit("lesson.moved", { venue: saved.venue });

const shipment = site.workflow("shipment", {
  input: {
    venue,
    parcels: field.list({ fields: { address: field.address() } }),
  },
  async run({ input }) {
    expectTypeOf(input.venue).toEqualTypeOf<"Hall" | "Garden">();
    for (const { address } of input.parcels) {
      expectTypeOf(address.city).toEqualTypeOf<string>();
      expectTypeOf(address.lines).toEqualTypeOf<readonly string[] | undefined>();
    }
  },
});
const parcels = [{ address: { line1: "10 The Street", city: "York", country: "GB" } }];
await shipment.start({ venue: "Hall", parcels }, { id: "parcel" });
// @ts-expect-error Only a current venue can receive a new shipment.
await shipment.start({ venue: saved.venue, parcels }, { id: "parcel" });
