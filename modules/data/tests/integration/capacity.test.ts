import type { CapacityRule, FieldDefinition } from "@repo/definition";
import { answerTo, ask, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { type Change, type RecordName, records, type Row } from "../../src/contract/index.ts";
import { randomFrom } from "../random.ts";
import { collection, creating, linkOf, openSite, signedInAs, siteOf, text } from "../site.ts";

const day = (number: number) => new Date(Date.UTC(2027, 0, 1 + number)).toISOString().slice(0, 10);

interface Stay {
  readonly roomId: string | null;
  readonly teacher: string;
  readonly from: string;
  readonly until: string;
  readonly people: number;
  readonly where: "here" | "online";
}

const room: FieldDefinition = { kind: "reference", to: "rooms", optional: true };
const during = ["from", "until"] as const;

const nights = ({ from, until }: Stay) => {
  const all = [];
  for (let number = 0; day(number) < until; number += 1)
    if (day(number) >= from) all.push(day(number));
  return all;
};
interface Wanted {
  readonly rule: CapacityRule;
  /** The places that a stay takes, in the words of a person. */
  readonly places: (stay: Stay) => string[];
  readonly amount: (stay: Stay) => number;
  readonly most: number;
}
const rules = {
  "as many as the room says": {
    rule: { max: { roomId: "beds" } },
    places: ({ roomId }) => [roomId ?? ""],
    amount: () => 1,
    most: 4,
  },
  "a number for each teacher and day": {
    rule: { max: 2, per: ["teacher", "from"] },
    places: ({ teacher, from }) => [`${teacher} ${from}`],
    amount: () => 1,
    most: 2,
  },
  "beds by the night, by head": {
    rule: { max: { roomId: "beds" }, during, counts: "people" },
    places: (stay) => nights(stay).map((night) => `${stay.roomId} ${night}`),
    amount: ({ people }) => people,
    most: 4,
  },
  "one at a time, if it is here": {
    rule: { max: 1, during, where: { where: "here" } },
    places: (stay) => (stay.where === "here" ? nights(stay) : []),
    amount: () => 1,
    most: 1,
  },
  "one in a room, if it has a room": {
    rule: { max: 1, per: ["roomId"], during },
    places: (stay) => (stay.roomId ? nights(stay).map((night) => `${stay.roomId} ${night}`) : []),
    amount: () => 1,
    most: 1,
  },
} satisfies Record<string, Wanted>;
const alone = Object.entries(rules).map(([name, rule]): [string, Wanted[]] => [name, [rule]]);
const together: [string, Wanted[]][] = [
  [
    "a teacher and a hall",
    [rules["a number for each teacher and day"], rules["one at a time, if it is here"]],
  ],
  [
    "beds and rooms",
    [rules["beds by the night, by head"], rules["one in a room, if it has a room"]],
  ],
];
it.each([...alone, ...together])(
  "never sells a place twice, and never refuses a free one: %s",
  async (name, wanted) => {
    const site = await openSite(
      siteOf({
        rooms: collection("records", { beds: { kind: "number" } }),
        stays: collection(
          "records",
          {
            roomId: room,
            teacher: text,
            from: { kind: "date" },
            until: { kind: "date" },
            people: { kind: "number", min: 1 },
            where: { kind: "select", options: ["here", "online"] },
          },
          { capacity: wanted.map(({ rule }) => rule) },
        ),
      }),
    );
    const random = randomFrom(name.length);
    const rooms: string[] = [];
    for (let number = 0; number < 2; number += 1)
      rooms.push((await site.create("rooms", { beds: 4 })).id);
    const needsRoom = wanted.some(({ rule }) => !Number.isFinite(rule.max));
    const anyStay = (): Stay => {
      const from = random.below(8);
      return {
        roomId: needsRoom || random.chance(0.7) ? random.pick(rooms) : null,
        teacher: random.pick(["Asha", "Tom"]),
        from: day(from),
        until: day(from + 1 + random.below(4)),
        people: 1 + random.below(3),
        where: random.pick(["here", "online"]),
      };
    };

    /** The same rules, counted in the simplest way. */
    const fits = (stays: readonly Stay[]) =>
      wanted.every(({ places, amount, most }) => {
        const taken = new Map<string, number>();
        for (const stay of stays)
          for (const place of places(stay))
            taken.set(place, (taken.get(place) ?? 0) + amount(stay));
        return [...taken.values()].every((sum) => sum <= most);
      });
    const saved = new Map<string, Stay>();
    const isFull = (error: Error) => {
      if (error instanceof Refusal && error.code === "full") return false;
      throw error;
    };

    const placeNames = new Set(
      wanted.flatMap(({ rule }) => [
        ...(Number.isFinite(rule.max) ? [] : Object.keys(rule.max)),
        ...(rule.per ?? []),
        ...(rule.during ?? []),
      ]),
    );
    const byHead = wanted.some(({ rule }) => rule.counts !== undefined);
    const newStays = () =>
      Array.from({ length: 10 }, () => ({ id: crypto.randomUUID(), stay: anyStay() }));
    const book = async (all: ReturnType<typeof newStays>) => {
      const isIn = await Promise.all(
        all.map(({ id, stay }) =>
          site.write([creating("stays", { ...stay }, id)]).then(() => true, isFull),
        ),
      );
      return {
        saved: all.filter((_, index) => isIn[index]),
        full: all.filter((_, index) => !isIn[index]),
      };
    };

    for (let round = 0; round < 6; round += 1) {
      const moving = [...saved.keys()]
        .filter(() => random.chance(0.4))
        .map((id) => ({ id, stay: anyStay() }));
      const [mixed, moved] = await Promise.all([
        book(newStays()),
        Promise.all(
          moving.map(({ id, stay }) =>
            site.update("stays", id, { ...stay }).then(() => true, isFull),
          ),
        ),
      ]);
      for (const { id, stay } of [...mixed.saved, ...moving.filter((_, index) => moved[index])])
        saved.set(id, stay);
      expect(fits([...saved.values()])).toBe(true);

      // Nobody moves or leaves now, so whoever is refused doesn't fit at the end either.
      const { saved: booked, full } = await book(newStays());
      for (const { id, stay } of booked) saved.set(id, stay);
      expect(fits([...saved.values()])).toBe(true);
      expect(full.filter(({ stay }) => fits([...saved.values(), stay]))).toEqual([]);

      const asked = anyStay();
      const place = Object.entries(asked).filter(([field]) => placeNames.has(field));
      const free = Number(await site.left("stays", Object.fromEntries(place)));
      const hasRoom = (people: number) =>
        fits([...saved.values(), { ...asked, people, where: "here" }]);
      const most = byHead ? [1, 2, 3, 4].filter(hasRoom).length : Number(hasRoom(1));
      expect(byHead ? free : Math.min(free, 1)).toBe(most);

      for (const id of [...saved.keys()].filter(() => random.chance(0.2))) {
        await site.delete("stays", id);
        saved.delete(id);
      }
    }
    const { items } = await site.list("stays");
    expect(new Map(items.map(({ id, from }) => [id, from]))).toEqual(
      new Map([...saved].map(([id, { from }]) => [id, from])),
    );
  },
);

async function fullClasses() {
  const site = await openSite(
    siteOf({
      classes: collection("records", { places: { kind: "number" } }),
      bookings: collection(
        "records",
        { classId: { kind: "reference", to: "classes" }, people: { kind: "number", min: 1 } },
        { capacity: [{ max: { classId: "places" }, counts: "people" }] },
      ),
    }),
  );
  const make = async (collection: string, values: Record<string, string | number>) =>
    (await site.create(collection, values)).id;
  const morning = await make("classes", { places: 3 });
  const evening = await make("classes", { places: 3 });
  const asha = await make("bookings", { classId: morning, people: 3 });
  const tom = await make("bookings", { classId: evening, people: 3 });
  return { site, morning, evening, asha, tom };
}

it("refuses an oversized availability request even if every place is valid", async () => {
  const { site, morning } = await fullClasses();
  const place = { classId: morning };
  const check = (places: readonly Row[]) =>
    site.call("data.left_many", { collection: "bookings", places });
  expect(await check([place])).toEqual([0]);
  await expect(check(Array.from({ length: 33 }, () => place))).rejects.toMatchObject({
    code: "invalid",
  });
});

const editBooking = (id: string, values: Row): Change => ({
  change: "update",
  collection: "bookings",
  id,
  values,
  if: null,
});

it("rolls back a transfer into a full class but lets two full classes swap bookings", async () => {
  const { site, morning, evening, asha, tom } = await fullClasses();
  const before = await site.list("bookings");
  const transfer = editBooking(asha, { classId: evening });
  await expect(site.write([editBooking(asha, { people: 2 }), transfer])).rejects.toMatchObject({
    code: "full",
    collection: "bookings",
    fields: ["classId"],
  });
  expect(await site.list("bookings")).toEqual(before);

  await site.write([transfer, editBooking(tom, { classId: morning })]);
  expect(await site.get("bookings", asha)).toMatchObject({ classId: evening, people: 3 });
  expect(await site.get("bookings", tom)).toMatchObject({ classId: morning, people: 3 });
});

it("lets overbooked classes reduce their numbers but refuses an increase", async () => {
  const { site, morning, evening, asha, tom } = await fullClasses();
  await site.update("classes", morning, { places: 1 });
  await site.update("classes", evening, { places: 1 });
  expect(await site.left("bookings", { classId: morning })).toBe(0);
  await site.update("bookings", tom, { people: 2 });
  await site.write([
    editBooking(asha, { classId: evening }),
    editBooking(tom, { classId: morning }),
    editBooking(asha, { people: 2 }),
  ]);
  expect(await site.get("bookings", asha)).toMatchObject({ classId: evening, people: 2 });
  expect(await site.get("bookings", tom)).toMatchObject({ classId: morning, people: 2 });
  await expect(site.update("bookings", tom, { people: 3 })).rejects.toMatchObject({ code: "full" });
  await expect(site.update("bookings", tom, { people: 0 })).rejects.toMatchObject({
    code: "out_of_range",
  });
  // A class that doesn't exist has no places.
  await expect(site.create("bookings", { classId: "gone", people: 1 })).rejects.toMatchObject({
    code: "full",
  });
});

it("says which of several rules is full, and what is left by one of them", async () => {
  const site = await openSite(
    siteOf({
      tables: collection("records", { name: text }, { label: "Tables" }),
      guests: collection(
        "records",
        {
          byBus: { kind: "boolean" },
          tableId: { kind: "reference", to: "tables", optional: true, label: "Table" },
        },
        {
          label: "Guests",
          capacity: [
            { name: "barn", max: 3 },
            { name: "bus", max: 1, where: { byBus: true } },
            { name: "tables", max: 1, per: ["tableId"] },
          ],
        },
      ),
    }),
  );
  const { id: tableId } = await site.create("tables", { name: "One" });
  await site.create("guests", { byBus: true, tableId });
  expect(await site.leftOf("guests", "barn")).toBe(2);
  expect(await site.leftOf("guests", "bus")).toBe(0);
  expect(await site.leftOf("guests", "tables", { tableId })).toBe(0);
  await expect(site.leftOf("guests", "boat")).rejects.toMatchObject({ code: "invalid" });

  await expect(site.create("guests", { byBus: true })).rejects.toMatchObject({
    code: "full",
    rule: "bus",
    fields: [],
  });
  await expect(site.create("guests", { tableId })).rejects.toMatchObject({
    code: "full",
    rule: "tables",
    fields: ["tableId"],
  });

  await site.create("guests", { byBus: false });
  await site.create("guests", { byBus: false });
  await expect(site.create("guests", { byBus: false })).rejects.toMatchObject({
    code: "full",
    rule: "barn",
  });
});

it("keeps a weekly hall to one class at a time, by the time of day", async () => {
  const time: FieldDefinition = { kind: "time" };
  const site = await openSite(
    siteOf({
      classes: collection(
        "records",
        { weekday: text, starts: time, ends: time },
        { capacity: [{ max: 1, per: ["weekday"], during: ["starts", "ends"] }] },
      ),
    }),
  );
  const add = (weekday: string, starts: string, ends: string) =>
    site.create("classes", { weekday, starts, ends });
  await add("Tuesday", "09:30", "10:30");
  await add("Tuesday", "10:30", "11:30");
  await add("Thursday", "10:00", "11:00");
  await expect(add("Tuesday", "10:00", "11:00")).rejects.toMatchObject({ code: "full" });
  await expect(add("Tuesday", "6.30pm", "19:30")).rejects.toMatchObject({
    code: "invalid",
    fields: ["starts"],
  });
});

it("limits what each account may have", async () => {
  const site = await openSite(
    siteOf({
      free: collection(
        "records",
        { month: text },
        { owned: true, capacity: [{ max: 2, per: ["accountId", "month"] }] },
      ),
    }),
  );
  const month = "2027-01";
  const ashaId = await site.account("asha");
  const tomId = await site.account("tom");
  const asha = signedInAs(ashaId);
  await site.create("free", { month }, asha);
  await site.create("free", { month }, asha);
  await site.create("free", { month }, signedInAs(tomId));
  await expect(site.create("free", { month }, asha)).rejects.toMatchObject({ code: "full" });
  expect(await site.left("free", { accountId: ashaId, month })).toBe(0);
  expect(await site.left("free", { accountId: tomId, month })).toBe(1);
  await site.create("free", { month: "2027-02" }, asha);
});

it("holds a place while somebody pays, and tells nobody but left", async () => {
  const site = await openSite(
    siteOf({
      bookings: collection(
        "records",
        { day: { kind: "date" }, email: text, link: { kind: "privateLink", path: "/b/$token" } },
        { capacity: [{ max: 2, per: ["day"] }], unique: [["email"]] },
      ),
    }),
  );
  const place = { day: "2027-01-01" };
  const booking = (id: string, email: string) => ({
    collection: "bookings",
    id,
    values: { ...place, email },
    accountId: null,
    paymentId: `payment of ${id}`,
  });
  const soon = (minutes: number) => site.clock.now + minutes * 60_000;
  const guest = (name: string) => ({
    visitor: { session: null, guest: name, preview: null, address: null },
  });

  await site.hold([booking("one", "a@x.com")], soon(30), "a");
  expect((await site.list("bookings")).items).toEqual([]);
  expect(await site.get("bookings", "one")).toBeNull();
  expect(await site.left("bookings", place)).toBe(1);
  expect(await site.left("bookings", place, guest("a"))).toBe(2);
  await expect(site.create("bookings", { ...place, email: "a@x.com" })).rejects.toMatchObject({
    code: "duplicate",
  });

  await site.create("bookings", { ...place, email: "b@x.com" });
  await expect(site.hold([booking("two", "c@x.com")], soon(30), "c")).rejects.toMatchObject({
    code: "full",
    collection: "bookings",
    fields: ["day"],
  });

  // The money arrives, and the hold becomes the booking.
  const names = [{ collection: "bookings", id: "one" }];
  await site.during(ask(records, "keep", { records: names, hold: null }));
  const bookingPage = await site.get("bookings", "one", { withPrivate: true });
  expect(bookingPage).toMatchObject({
    email: "a@x.com",
    paymentId: "payment of one",
  });

  const { $link } = linkOf(bookingPage?.link);
  expect(await site.get("bookings", { link: $link.token }, {}, signedInAs(null))).toMatchObject({
    id: "one",
    email: "a@x.com",
  });
  await site.during(ask(records, "remove", { records: names }));
  await site.hold([booking("three", "c@x.com")], soon(-1), "c");
  // That one ran out at once, so both the place and the address are free.
  expect(await site.left("bookings", place)).toBe(1);
  await site.create("bookings", { ...place, email: "c@x.com" });
});

const school = siteOf({
  classes: collection("records", { places: { kind: "number" } }),
  bookings: collection(
    "records",
    { classId: { kind: "reference", to: "classes" }, note: { kind: "text", optional: true } },
    { capacity: [{ max: { classId: "places" } }] },
  ),
});

it("keeps both students and lets staff edit a note after a two-place class drops to one", async () => {
  const site = await openSite(school);
  const { id: classId } = await site.create("classes", { places: 2 });
  const asha = await site.create("bookings", { classId });
  const tom = await site.create("bookings", { classId });

  await site.update("classes", classId, { places: 1 });
  await site.update("bookings", asha.id, { note: "Bring an apron" });

  expect(await site.get("bookings", asha.id)).toMatchObject({ classId, note: "Bring an apron" });
  expect(await site.get("bookings", tom.id)).toEqual(tom);
  await expect(site.create("bookings", { classId })).rejects.toMatchObject({ code: "full" });
});

it("gives buyers the place that they held, also when staff have lowered the number", async () => {
  const site = await openSite(school);
  const { id: classId } = await site.create("classes", { places: 2 });
  await site.create("bookings", { classId });
  const buy = (id: string) => [
    { collection: "bookings", id, values: { classId }, accountId: null, paymentId: "payment" },
  ];
  const until = site.clock.now + 60_000;
  await site.hold(buy("held"), until, "a");
  await site.update("classes", classId, { places: 1 });
  await expect(site.hold(buy("late"), until, "a")).rejects.toMatchObject({ code: "full" });
  const names = [{ collection: "bookings", id: "held" }];
  await site.during(ask(records, "keep", { records: names, hold: null }));
  expect(await site.get("bookings", "held")).toMatchObject({ classId, paymentId: "payment" });
});

it("makes a held record real, also after its time if nobody took the place", async () => {
  const site = await openSite(
    siteOf({
      bookings: collection(
        "records",
        { day: { kind: "date" } },
        { capacity: [{ max: 1, per: ["day"] }] },
      ),
    }),
  );
  const place = { day: "2027-01-01" };
  const booking = {
    collection: "bookings",
    id: "one",
    values: place,
    accountId: null,
    paymentId: "payment",
  };
  const makeReal = (id: string) =>
    site.during(ask(records, "keep", { records: [{ collection: "bookings", id }], hold: null }));

  await site.hold([booking], site.clock.now - 60_000, "a");
  const other = (await site.create("bookings", place)).id;
  await expect(makeReal("one")).rejects.toMatchObject({ code: "full" });
  await site.delete("bookings", other);
  await makeReal("one");
  expect(await site.get("bookings", "one")).toMatchObject({ ...place, paymentId: "payment" });
  await expect(makeReal("never")).rejects.toMatchObject({ code: "not_found" });
});

it("refuses to extend or confirm an expired hold while the last place belongs to someone else", async () => {
  const site = await openSite(
    siteOf({ bookings: collection("records", { name: text }, { capacity: [{ max: 1 }] }) }),
  );
  const original = { collection: "bookings", id: "original" };
  const recordsToKeep = [
    { ...original, values: { name: "Asha" }, accountId: null, paymentId: "paid" },
  ];
  await site.hold(recordsToKeep, site.clock.now - 1, "asha");
  const other = await site.create("bookings", { name: "Tom" });
  const extend = { until: site.clock.now + 60_000, by: "asha" };
  const keep = (hold: typeof extend | null) =>
    site.during(ask(records, "keep", { records: [original], hold }));
  for (const hold of [extend, null]) {
    await expect(keep(hold)).rejects.toMatchObject({ code: "full", collection: "bookings" });
    expect((await site.list("bookings")).items).toMatchObject([{ id: other.id, name: "Tom" }]);
  }
  await site.delete("bookings", other.id);
  await keep(extend);
  expect(await site.left("bookings", {})).toBe(0);
  expect(await site.get("bookings", original.id)).toBeNull();
  await keep(null);
  expect((await site.list("bookings")).items).toMatchObject([{ name: "Asha", paymentId: "paid" }]);
});

it("knows what a deletion takes with it, and tells other modules in the same transaction", async () => {
  let locked = true;
  const heard: RecordName[] = [];
  const listener = {
    id: "listener",
    migrations: [],
    answers: [
      answerTo(records, "removed", ({ records: names }) =>
        locked
          ? Effect.fail(new Refusal({ code: "in_use", message: "The stay is still open." }))
          : Effect.sync(() => void heard.push(...names)),
      ),
    ],
  };
  const site = await openSite(
    siteOf({
      stays: collection("records", { name: text }),
      meals: collection("records", {
        stayId: { kind: "reference", to: "stays", whenDeleted: "delete" },
      }),
      stars: collection("records", {
        mealIds: { kind: "reference", to: "meals", many: true, whenDeleted: "delete" },
      }),
      notes: collection("records", {
        stayId: { kind: "reference", to: "stays", whenDeleted: "clear", optional: true },
      }),
    }),
    undefined,
    [listener],
  );
  const stay = (await site.create("stays", { name: "Asha" })).id;
  const meal = (await site.create("meals", { stayId: stay })).id;
  const star = (await site.create("stars", { mealIds: [meal] })).id;
  const note = await site.create("notes", { stayId: stay });
  const all = [
    { collection: "stays", id: stay },
    { collection: "meals", id: meal },
    { collection: "stars", id: star },
  ];
  const [first] = all;
  expect(await site.during(ask(records, "going_with", { records: all.slice(0, 1) }))).toEqual(all);
  await expect(site.delete("stays", stay)).rejects.toMatchObject({ code: "in_use" });
  for (const { collection, id } of all)
    expect(await site.get(collection, id)).toMatchObject({ id });
  expect(await site.get("notes", note.id)).toMatchObject({ stayId: stay });
  locked = false;
  await site.during(ask(records, "remove", { records: all.slice(0, 1) }));
  expect(await site.get("notes", note.id)).toMatchObject({ stayId: null });
  expect(heard).toHaveLength(all.length);
  expect(heard).toEqual(expect.arrayContaining(all));
  expect(await site.during(ask(records, "find", all[1]!))).toMatchObject({ isDeleted: true });
  expect(await site.during(ask(records, "describe", { records: all }))).toMatchObject({
    stays: [{ id: first?.id, name: "Asha" }],
  });
});

it("lets a module change other records when some go, and bring back none of them", async () => {
  let doing: "remove" | "keep" = "remove";

  const locksmith = {
    id: "locksmith",
    migrations: [],
    answers: [
      answerTo(records, "removed", ({ records: names }) => {
        if (!names.some(({ collection: name }) => name === "stays")) return Effect.void;
        return doing === "remove"
          ? ask(records, "remove", { records: [...names, { collection: "keys", id: key }] })
          : ask(records, "keep", { records: names, hold: null });
      }),
    ],
  };
  const site = await openSite(
    siteOf({
      stays: collection("records", { name: text }),
      keys: collection("records", { name: text }),
      bills: collection("records", {
        stayId: { kind: "reference", to: "stays", whenDeleted: "refuse" },
      }),
    }),
    undefined,
    [locksmith],
  );
  const stay = (await site.create("stays", { name: "Asha" })).id;
  const key = (await site.create("keys", { name: "Front door" })).id;
  const bill = (await site.create("bills", { stayId: stay })).id;

  await expect(site.delete("stays", stay)).rejects.toMatchObject({ code: "in_use" });
  await site.delete("bills", bill);
  doing = "keep";
  await expect(site.delete("stays", stay, true)).rejects.toMatchObject({ code: "invalid" });
  expect(await site.get("keys", key)).toMatchObject({ name: "Front door" });

  expect(await site.get("stays", stay)).toMatchObject({ name: "Asha" });
  doing = "remove";
  await site.delete("stays", stay);
  expect(await site.get("stays", stay)).toBeNull();
  expect(await site.get("keys", key)).toBeNull();
});

it("checks capacity when staff repair a missing party size before restoring the rule", async () => {
  const counted = siteOf({
    bookings: collection(
      "records",
      { student: text, people: { kind: "number" } },
      {
        capacity: [{ max: 2, counts: "people" }],
      },
    ),
  });
  const site = await openSite(counted);
  await site.create("bookings", { student: "Asha", people: 1 });
  await site.release(siteOf({ bookings: collection("records", { student: text }) }));
  const ben = await site.create("bookings", { student: "Ben" });
  await expect(site.prepareRelease(counted)).rejects.toThrow("bookings.people is required");

  const repair = (people: number) =>
    site.write(
      [{ change: "update", collection: "bookings", id: ben.id, values: { people }, if: null }],
      { release: 1 },
    );
  await expect(repair(2)).rejects.toMatchObject({ code: "full" });
  await repair(1);
  await site.release(counted);
  expect(await site.left("bookings", {})).toBe(0);
});

it("lets staff annotate an old same-day stay after the hotel starts counting nights", async () => {
  const fields = { from: { kind: "date" }, until: { kind: "date" }, note: text } as const;
  const site = await openSite(siteOf({ stays: collection("records", fields) }));
  const stay = await site.create("stays", { from: day(1), until: day(1), note: "Day visit" });
  await site.release(
    siteOf({ stays: collection("records", fields, { capacity: [{ max: 1, during }] }) }),
  );

  await site.update("stays", stay.id, { note: "Paid in person" });
  expect(await site.get("stays", stay.id)).toMatchObject({ note: "Paid in person" });
  await expect(site.update("stays", stay.id, { until: day(0) })).rejects.toMatchObject({
    code: "invalid",
  });
});

it("checks a late payment against the fields required since its hold expired", async () => {
  const bookings = (venue: FieldDefinition) =>
    siteOf({ bookings: collection("records", { name: text, venue }) });
  const site = await openSite(bookings({ kind: "text", optional: true }));
  const held = { collection: "bookings", id: "paid" };
  await site.hold(
    [{ ...held, values: { name: "Asha" }, accountId: null, paymentId: "payment" }],
    site.clock.now - 1,
    "asha",
  );
  await site.create("bookings", { name: "Tom", venue: "Garden" });
  const confirm = () => site.during(ask(records, "keep", { records: [held], hold: null }));
  await site.release(bookings(text));
  await expect(confirm()).rejects.toMatchObject({ code: "invalid", fields: ["venue"] });
  expect(await site.get("bookings", held.id)).toBeNull();
  await site.release(bookings({ kind: "text", default: "Hall" }));
  await confirm();
  expect(await site.get("bookings", held.id)).toMatchObject({
    name: "Asha",
    venue: "Hall",
    paymentId: "payment",
  });
});

it.each(["2027-01-09", "2027-01-10"])(
  "refuses a stay starting %s that has no nights on both reads and writes",
  async (from) => {
    const fields = {
      from: { kind: "date" },
      until: { kind: "date" },
      people: { kind: "number" },
    } as const;
    const stays = collection("records", fields, {
      capacity: [{ max: 6, counts: "people", during: ["from", "until"] }],
    });
    const site = await openSite(siteOf({ stays }));
    await site.create("stays", { from: "2027-01-08", until: "2027-01-11", people: 4 });
    const dates = { from, until: "2027-01-09" };
    await expect(site.create("stays", { ...dates, people: 1 })).rejects.toMatchObject({
      code: "invalid",
    });
    await expect(site.left("stays", dates)).rejects.toMatchObject({ code: "invalid" });
  },
);
