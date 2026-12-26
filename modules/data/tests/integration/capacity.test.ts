import type { CapacityRule, FieldDefinition } from "@repo/definition";
import { Database, Refusal } from "@repo/module/runtime";
import { watched } from "@repo/testing/watched-storage";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { AfterDeleting, isDeleted, Records, refusalOf } from "../../src/index.ts";
import { randomFrom } from "../random.ts";
import { collection, creating, openSite, signedInAs, siteOf, text } from "../site.ts";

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

it("lets two people exchange places, and keeps bookings when staff lower the number", async () => {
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
  const move = (id: string, classId: string) =>
    ({
      change: "update",
      collection: "bookings",
      id,
      values: { classId },
      if: null,
    }) as const;

  await expect(site.write([move(asha, evening)])).rejects.toMatchObject({
    code: "full",
    collection: "bookings",
    fields: ["classId"],
    fix: expect.stringContaining("classes.places"),
  });
  await site.write([move(asha, evening), move(tom, morning)]);

  await site.update("classes", morning, { places: 1 });
  await site.update("classes", evening, { places: 1 });
  expect(await site.left("bookings", { classId: morning })).toBe(0);
  await site.update("bookings", tom, { people: 2 });
  await site.write([
    move(asha, morning),
    move(tom, evening),
    { ...move(asha, morning), values: { people: 2 } },
  ]);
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
    message: `There isn't enough room in Guests for "Bus".`,
  });
  await expect(site.create("guests", { tableId })).rejects.toMatchObject({
    code: "full",
    rule: "tables",
    message: `There isn't enough room in Guests for this "Table".`,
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
  const asha = signedInAs("asha");
  await site.create("free", { month }, asha);
  await site.create("free", { month }, asha);
  await site.create("free", { month }, signedInAs("tom"));
  await expect(site.create("free", { month }, asha)).rejects.toMatchObject({ code: "full" });
  expect(await site.left("free", { accountId: "asha", month })).toBe(0);
  expect(await site.left("free", { accountId: "tom", month })).toBe(1);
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
  const inBatch = (
    work: (records: Records["Service"]) => ReturnType<Records["Service"]["create"]>,
  ) =>
    site.during(
      Effect.gen(function* () {
        const { batch } = yield* Database;
        yield* batch(yield* work(yield* Records));
      }).pipe(Effect.catchTag("RuleBroken", (broken) => Effect.fail(refusalOf(broken) ?? broken))),
    );
  const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const guest = (name: string) => ({
    visitor: { session: null, guest: name, preview: null, address: null },
  });

  await inBatch(({ hold }) =>
    hold([booking("one", "a@x.com")], { until: soon(30), by: "a", areTheirs: true }),
  );
  expect((await site.list("bookings")).items).toEqual([]);
  expect(await site.get("bookings", "one")).toBeNull();
  expect(await site.left("bookings", place)).toBe(1);
  expect(await site.left("bookings", place, guest("a"))).toBe(2);
  await expect(site.create("bookings", { ...place, email: "a@x.com" })).rejects.toMatchObject({
    code: "duplicate",
  });

  await site.create("bookings", { ...place, email: "b@x.com" });
  await expect(
    inBatch(({ hold }) =>
      hold([booking("two", "c@x.com")], { until: soon(30), by: "c", areTheirs: true }),
    ),
  ).rejects.toMatchObject({ code: "full", collection: "bookings", fields: ["day"] });

  // The money arrives, and the hold becomes the booking.
  await site.during(
    Effect.gen(function* () {
      const { batch } = yield* Database;
      const records = yield* Records;
      const paid = [booking("one", "a@x.com")];
      yield* batch([...(yield* records.release(paid)), ...(yield* records.create(paid))]);
    }),
  );
  expect(await site.get("bookings", "one", { withPrivate: true })).toMatchObject({
    email: "a@x.com",
    paymentId: "payment of one",
    link: { $link: { url: expect.stringMatching(/^\/b\/[0-9a-f]{40}$/u) } },
  });

  await inBatch((records) => records.delete([booking("one", "")]));
  await inBatch(({ hold }) =>
    hold([booking("three", "c@x.com")], { until: soon(-1), by: "c", areTheirs: true }),
  );
  // That one ran out at once, so both the place and the address are free.
  expect(await site.left("bookings", place)).toBe(1);
  await site.create("bookings", { ...place, email: "c@x.com" });
});

it("gives buyers the place that they held, also when staff have lowered the number", async () => {
  const classes = collection("records", { places: { kind: "number" } });
  const bookings = collection(
    "records",
    { classId: { kind: "reference", to: "classes" } },
    { capacity: [{ max: { classId: "places" } }] },
  );
  const site = await openSite(siteOf({ classes, bookings }));
  const { id: classId } = await site.create("classes", { places: 2 });
  await site.create("bookings", { classId });
  const buy = (id: string) => [
    { collection: "bookings", id, values: { classId }, accountId: null, paymentId: "payment" },
  ];
  const inBatch = (
    work: (records: Records["Service"]) => ReturnType<Records["Service"]["create"]>,
  ) =>
    site.during(
      Effect.gen(function* () {
        yield* (yield* Database).batch(yield* work(yield* Records));
      }).pipe(Effect.catchTag("RuleBroken", (broken) => Effect.fail(refusalOf(broken) ?? broken))),
    );
  const until = new Date(Date.now() + 60_000);
  await inBatch(({ hold }) => hold(buy("held"), { until, by: "a", areTheirs: true }));
  await site.update("classes", classId, { places: 1 });
  await expect(inBatch(({ create }) => create(buy("late")))).rejects.toMatchObject({
    code: "full",
  });
  await inBatch(({ create }) => create(buy("held")));
  expect(await site.get("bookings", "held")).toMatchObject({ classId, paymentId: "payment" });
});

it("reads what is near in time, and not the whole past of a hall", async () => {
  const lessons = collection(
    "records",
    { from: { kind: "date" }, until: { kind: "date" }, note: { kind: "text", optional: true } },
    { capacity: [{ max: 1, during }] },
  );
  let read = 0;
  const site = await openSite(siteOf({ lessons }), (real) =>
    watched(real, { after: ({ rowsRead }) => void (read += rowsRead) }),
  );
  await site.rows(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
    INSERT INTO records_lessons (id, version, created_at, updated_at, "from:date", "until:date")
    SELECT 'old' || i, 'v', i, i, date('2015-01-01', '+' || i || ' days'),
      date('2015-01-02', '+' || i || ' days') FROM n`);
  read = 0;
  await site.create("lessons", { from: day(1), until: day(2) });
  expect(await site.left("lessons", { from: day(1), until: day(5) })).toBe(0);
  await site.update("lessons", "old2000", { note: "Paid late" });
  expect(read).toBeGreaterThan(0);
  // Cloudflare bills every row that the database looks at, and long work holds everybody.
  expect(read).toBeLessThan(200);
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
  const names = [{ collection: "bookings", id: "one" }];
  const booking = { ...names[0]!, values: place, accountId: null, paymentId: "payment" };
  const inBatch = (work: (records: Records["Service"]) => ReturnType<Records["Service"]["keep"]>) =>
    site.during(
      Effect.gen(function* () {
        const { batch } = yield* Database;
        yield* batch(yield* work(yield* Records));
      }).pipe(Effect.catchTag("RuleBroken", (broken) => Effect.fail(refusalOf(broken) ?? broken))),
    );
  const over = { until: new Date(Date.now() - 60_000), by: "a", areTheirs: true };

  await inBatch(({ hold }) => hold([booking], over));
  const other = (await site.create("bookings", place)).id;
  await expect(inBatch(({ keep }) => keep(names, null))).rejects.toMatchObject({ code: "full" });
  await site.delete("bookings", other);
  await inBatch(({ keep }) => keep(names, null));
  expect(await site.get("bookings", "one")).toMatchObject({ ...place, paymentId: "payment" });
  await expect(
    inBatch(({ keep }) => keep([{ collection: "bookings", id: "never" }], null)),
  ).rejects.toMatchObject({ code: "not_found" });
});

it("knows what a deletion takes with it, and tells other modules in the same batch", async () => {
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
  );
  const stay = (await site.create("stays", { name: "Asha" })).id;
  const meal = (await site.create("meals", { stayId: stay })).id;
  const star = (await site.create("stars", { mealIds: [meal] })).id;
  await site.create("notes", { stayId: stay });
  const all = [
    { collection: "stays", id: stay },
    { collection: "meals", id: meal },
    { collection: "stars", id: star },
  ];
  await site.during(
    Effect.gen(function* () {
      const { sql, batch } = yield* Database;
      const records = yield* Records;
      expect(yield* records.goingWith([all[0]!])).toEqual(all);
      yield* sql`CREATE TABLE heard (collection TEXT, id TEXT)`;
      const hear = sql`INSERT INTO heard SELECT DISTINCT collection, id FROM pakshi_touched
        WHERE ${isDeleted(sql, "collection", "id")}`;
      yield* batch(
        yield* records
          .delete([all[0]!])
          .pipe(Effect.provideService(AfterDeleting, Effect.succeed([hear]))),
      );
      expect(yield* sql`SELECT collection, id FROM heard`).toEqual(expect.arrayContaining(all));
      expect(yield* records.find(all[1]!)).toMatchObject({ isDeleted: true });
      expect(yield* records.describe(all)).toMatchObject({ stays: [{ id: stay, name: "Asha" }] });
    }),
  );
});
