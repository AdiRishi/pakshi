import { accounts } from "@repo/accounts/contract";
import type { Fields } from "@repo/definition";
import { ask, tell } from "@repo/module/runtime";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { type Change, records, type Row } from "../../src/contract/index.ts";
import {
  collection,
  creating,
  imageOf,
  linkOf,
  photo,
  openSite,
  signedInAs,
  siteOf,
  text,
} from "../site.ts";

const supplies = collection(
  "records",
  {
    name: text,
    left: { kind: "number", min: 0, max: 100, default: 10 },
    note: { kind: "text", optional: true },
    tags: { kind: "select", options: ["new", "old"], many: true, default: ["new"] },
    price: { kind: "money", currency: "GBP", optional: true },
    on: { kind: "date", optional: true },
    until: { kind: "datetime", optional: true },
    parts: {
      kind: "list",
      optional: true,
      fields: { size: { kind: "number" }, due: { kind: "datetime", optional: true } },
    },
  },
  { unique: [["name"]] },
);

it("returns what it saved, with defaults, and changes only what it is told to", async () => {
  const site = await openSite(siteOf({ supplies }));
  const saved = await site.create("supplies", {
    name: "Soap",
    price: { $money: [250, "GBP"] },
    on: "2027-02-14",
    until: { $date: "2027-02-14T09:00Z" },
    parts: [{ size: 3, due: { $date: "2027-01-01T00:00:00.000Z" } }],
  });
  const expected = {
    name: "Soap",
    left: 10,
    note: null,
    tags: ["new"],
    price: { $money: [250, "GBP"] },
    on: "2027-02-14",
    until: { $date: "2027-02-14T09:00:00.000Z" },
    parts: [{ id: expect.any(String), size: 3, due: { $date: "2027-01-01T00:00:00.000Z" } }],
    paymentId: null,
  };
  expect(saved).toMatchObject(expected);
  const id = saved.id;
  const changed = await site.update("supplies", id, { left: { add: -4 }, note: "Low", parts: [] });
  expect(changed).toMatchObject({ ...expected, left: 6, note: "Low", parts: [] });
  expect(changed.version).not.toBe(saved.version);
  expect(await site.get("supplies", { name: "Soap" })).toEqual(changed);
});

it("rolls back a batch and its event when an older site omits a newly required venue", async () => {
  const enquiries = collection("form", { name: text });
  const first = siteOf({ bookings: collection("records", { name: text }), enquiries });
  const handlers = { ...first.handlers, events: [{ event: "form.submitted", name: "Follow up" }] };
  const site = await openSite({ ...first, handlers });
  await site.release({
    ...first,
    handlers,
    collections: { bookings: collection("records", { name: text, venue: text }), enquiries },
  });

  const enquiry = creating("enquiries", { name: "Asha" });
  const booking = creating("bookings", { name: "Mina" });
  await expect(site.write([enquiry, booking], { release: 1 })).rejects.toMatchObject({
    code: "invalid",
    collection: "bookings",
    fields: ["venue"],
  });
  await site.settle();
  expect(site.events).toEqual([]);
  expect(await site.get("enquiries", enquiry.id)).toBeNull();
  expect(await site.get("bookings", booking.id)).toBeNull();

  await site.write([enquiry, creating("bookings", { name: "Mina", venue: "Hall" })]);
  await site.settle();
  expect(site.events).toMatchObject([{ name: "form.submitted" }]);
  expect((await site.list("bookings")).items).toMatchObject([{ name: "Mina", venue: "Hall" }]);
});

it("requires a venue until the release that makes it optional goes live", async () => {
  const site = await openSite(
    siteOf({ bookings: collection("records", { name: text, venue: text }) }),
  );
  const release = await site.prepareRelease(
    siteOf({
      bookings: collection("records", {
        name: text,
        venue: { kind: "text", optional: true },
      }),
    }),
  );
  const book = () => site.create("bookings", { name: "Asha" }, { release });
  await expect(book()).rejects.toMatchObject({ code: "invalid", fields: ["venue"] });
  await site.create("bookings", { name: "Mira", venue: "Hall" }, { release });
  expect((await site.list("bookings")).items).toMatchObject([{ name: "Mira", venue: "Hall" }]);

  await site.activate(release);
  await book();
  expect((await site.list("bookings")).items).toHaveLength(2);
});

it("checks the final venue and uses live defaults when an older site saves a booking", async () => {
  const site = await openSite(
    siteOf({
      bookings: collection("records", { name: text, venue: { kind: "text", optional: true } }),
    }),
  );
  const requireVenue = (venue: Fields[string]) =>
    site.release(
      siteOf({
        bookings: collection("records", {
          name: text,
          venue,
          guests: { kind: "number", default: 0 },
        }),
      }),
    );
  await requireVenue(text);
  const older = { release: 1 };
  const { id } = await site.create("bookings", { name: "Asha", venue: "Hall" }, older);
  const setVenue = (venue: string | null): Change => ({
    change: "update",
    collection: "bookings",
    id,
    values: { venue },
    if: null,
  });
  for (const empty of [null, "   "])
    await expect(site.write([setVenue(empty)], older)).rejects.toMatchObject({
      code: "invalid",
      fields: ["venue"],
    });
  expect(await site.get("bookings", id)).toMatchObject({ venue: "Hall", guests: 0 });
  await site.write([setVenue(null), setVenue("Garden")], older);
  expect(await site.get("bookings", id)).toMatchObject({ venue: "Garden", guests: 0 });

  await requireVenue({ kind: "text", default: "Studio" });
  await site.write([setVenue(null)], older);
  expect(await site.get("bookings", id)).toMatchObject({ venue: "Studio" });
});

it("refuses more choices than max allows, and none where one is needed", async () => {
  const site = await openSite(
    siteOf({
      supplies,
      baskets: collection("records", {
        supplyIds: { kind: "reference", to: "supplies", many: true, max: 1 },
        days: { kind: "select", label: "Days", options: ["Mon", "Tue", "Wed"], many: true, max: 2 },
      }),
    }),
  );
  const soap = (await site.create("supplies", { name: "Soap" })).id;
  const tea = (await site.create("supplies", { name: "Tea" })).id;
  const full = { supplyIds: [soap], days: ["Mon", "Tue"] };
  expect(await site.create("baskets", full)).toMatchObject(full);
  await expect(
    site.create("baskets", { supplyIds: [soap, tea], days: ["Mon", "Tue", "Wed"] }),
  ).rejects.toMatchObject({ code: "invalid", fields: ["supplyIds", "days"] });
  await expect(site.create("baskets", { supplyIds: [], days: [] })).rejects.toMatchObject({
    code: "invalid",
    fields: ["supplyIds", "days"],
    problems: [{ field: "supplyIds" }, { field: "days", label: "Days" }],
  });
});

it("delivers no sales when a row is invalid, even partway through a batch", async () => {
  const event = "seats.sold";
  const extension = "pakshi-seats";
  const definition = siteOf({});
  const site = await openSite({
    ...definition,
    events: { [event]: { extension, fields: { row: { kind: "number", min: 1 } } } },
    handlers: { ...definition.handlers, events: [{ event, name: "Record sale" }] },
  });
  const sale = (row: number) => ({ event, values: { row }, once: null });
  const sell = (...rows: number[]) =>
    site.call("data.write", { changes: [], events: rows.map(sale) }, { extension });
  const refusal = { code: "out_of_range", fields: ["row"] };
  await expect(site.call("events.emit", sale(0), { extension })).rejects.toMatchObject(refusal);
  await expect(sell(5, 0)).rejects.toMatchObject(refusal);
  await site.settle();
  expect(site.events).toEqual([]);

  await sell(5, 6);
  await site.settle();
  expect(site.events).toMatchObject([{ event: { row: 5 } }, { event: { row: 6 } }]);
});

it("leaves nothing behind when one change of a batch is refused", async () => {
  const site = await openSite(siteOf({ supplies }));
  const soap = (await site.create("supplies", { name: "Soap", left: 3 })).id;
  const tea = (await site.create("supplies", { name: "Tea", left: 1 })).id;
  const before = await site.list("supplies");
  const take = (id: string, amount: number, condition: Row | null = null) =>
    ({
      change: "update",
      collection: "supplies",
      id,
      values: { left: { add: -amount } },
      if: condition,
    }) as const;
  const oil = creating("supplies", { name: "Oil" });

  await expect(site.write([oil, take(soap, 1), take(tea, 2)])).rejects.toMatchObject({
    code: "out_of_range",
    collection: "supplies",
    fields: ["left"],
    fix: expect.any(String),
  });
  await expect(
    site.write([oil, take(soap, 1), take(tea, 1, { name: "Coffee" })]),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(
    site.write([oil, take(soap, 1), creating("supplies", { name: "Tea" })]),
  ).rejects.toMatchObject({ code: "duplicate", fields: ["name"] });
  await expect(site.write([oil, take("nobody", 1)])).rejects.toMatchObject({ code: "not_found" });
  await expect(site.write([oil, creating("supplies", { left: 200 })])).rejects.toMatchObject({
    code: "invalid",
    fields: ["name", "left"],
  });
  expect(await site.list("supplies")).toEqual(before);

  await site.write([oil, take(soap, 1), take(tea, 1)]);
  expect((await site.list("supplies", { orderBy: [["name", "asc"]] })).items).toMatchObject([
    { name: "Oil", left: 10 },
    { name: "Soap", left: 2 },
    { name: "Tea", left: 0 },
  ]);
});

it("saves one record when many people upsert the same key at once", async () => {
  const votes = collection(
    "records",
    { day: { kind: "date" }, choice: text },
    { owned: true, unique: [["accountId", "day"]] },
  );
  const site = await openSite(siteOf({ votes }));
  const asha = await site.account("asha");
  const tom = await site.account("tom");
  const vote = (account: string, choice: string) =>
    site.write(
      [
        {
          change: "upsert",
          collection: "votes",
          id: crypto.randomUUID(),
          key: { day: "2027-01-01" },
          values: { choice },
        },
      ],
      signedInAs(account),
    );
  await Promise.all(
    Array.from({ length: 30 }, (_, index) => vote(index % 2 ? asha : tom, `${index}`)),
  );
  const { items } = await site.list("votes");
  expect(items).toHaveLength(2);
  expect(new Set(items.map(({ accountId }) => accountId))).toEqual(new Set([asha, tom]));
  await vote(asha, "last");
  expect(await site.get("votes", { day: "2027-01-01" }, {}, signedInAs(asha))).toMatchObject({
    choice: "last",
  });
});

it("finds the one record that each account has, without a key", async () => {
  const profiles = collection("records", { name: text }, { owned: true, unique: [["accountId"]] });
  const site = await openSite(siteOf({ profiles }));
  const tom = signedInAs(await site.account("tom"));
  await site.create("profiles", { name: "tom" }, tom);
  await site.create("profiles", { name: "asha" }, signedInAs(await site.account("asha")));
  expect(await site.get("profiles", {}, {}, tom)).toMatchObject({ name: "tom" });
  await expect(site.get("profiles", {})).rejects.toMatchObject({ code: "invalid" });
});

it("never lets a visitor reach the records of somebody else", async () => {
  const letters = collection("records", { email: text }, { owned: true, unique: [["email"]] });
  const site = await openSite(siteOf({ letters }));
  const asha = signedInAs(await site.account("asha"));
  const tom = signedInAs(await site.account("tom"));
  const { id } = await site.create("letters", { email: "a@example.com" }, asha);
  const change = { collection: "letters", id, if: null } as const;
  await expect(
    site.write([{ ...change, change: "update", values: { email: "t@example.com" } }], tom),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(site.write([{ ...change, change: "delete" }], tom)).rejects.toMatchObject({
    code: "not_found",
  });
  const key = { email: "a@example.com" };
  await expect(
    site.write([{ change: "upsert", collection: "letters", id: "x", key, values: {} }], tom),
  ).rejects.toMatchObject({ code: "duplicate", fields: ["email"] });
  expect((await site.list("letters", {}, tom)).items).toEqual([]);
  expect((await site.list("letters", {}, asha)).items).toHaveLength(1);
  expect((await site.list("letters", {}, signedInAs(null))).items).toEqual([]);
});

it("lets a visitor reach nothing of somebody else, also behind a reference", async () => {
  const optional = { optional: true } as const;
  const site = await openSite(
    siteOf({
      pets: collection("records", { name: text }, { owned: true }),
      partners: collection("records", {
        name: text,
        link: { kind: "privateLink", path: "/partners/$token" },
      }),
      walks: collection(
        "records",
        {
          petId: { kind: "reference", to: "pets", ...optional },
          partnerId: { kind: "reference", to: "partners", ...optional },
          walkerId: { kind: "account", ...optional },
        },
        { owned: true },
      ),
    }),
  );
  const ashaId = await site.account("asha");
  const tomId = await site.account("tom");
  const tom = signedInAs(tomId);
  const partner = await site.create("partners", { name: "St Mary's" });
  const rex = {
    id: "rex",
    languages: [
      {
        language: "en",
        values: { name: "Rex" },
        seo: { title: null, description: null },
        oldPaths: [],
      },
    ],
  };
  const assign = async (account: string) => {
    expect(
      await site.importing("import.save", {
        collection: "pets",
        run: crypto.randomUUID(),
        entries: [{ source: account, entry: { ...rex, account } }],
      }),
    ).toEqual([null]);
  };
  await assign("asha@home.example");
  // The business may point at anybody's.
  const { id } = await site.create("walks", {
    accountId: tomId,
    petId: rex.id,
    partnerId: partner.id,
    walkerId: ashaId,
  });

  const asked = { include: ["pet", "walker", "account"] };
  const mine = await site.get("walks", id, asked, tom);
  expect(mine?.pet).toBeNull();
  expect(mine?.walker).toEqual({ id: ashaId, name: "asha" });
  expect(mine?.account).toEqual({ id: tomId, name: "tom" });
  expect(await site.get("walks", id, { include: ["pet", "partner", "walker"] })).toMatchObject({
    pet: { name: "Rex" },
    partner: { name: "St Mary's" },
    walker: { email: "asha@home.example" },
  });
  const byPet = { where: { pet: { name: "Rex" } } };
  expect((await site.list("walks", byPet, tom)).items).toEqual([]);
  expect((await site.list("walks", byPet)).items).toHaveLength(1);

  // A number and a sentence tell something too.
  expect(await site.count("walks", byPet, tom)).toBe(0);
  expect(await site.count("pets", {}, tom)).toBe(0);
  expect(await site.count("pets", {}, signedInAs(null))).toBe(0);
  const whyNot = async (one: string) => {
    const change = { change: "update", collection: "pets", id: one, values: {}, if: null } as const;
    const saved = site.write([change], tom);
    await expect(saved).rejects.toMatchObject({ code: "not_found" });
    return saved.catch(({ message }: Error) => message.replace(one, ""));
  };
  expect(await whyNot(rex.id)).toBe(await whyNot("nothing"));
  await expect(site.create("pets", { name: "Rex" }, signedInAs(null))).rejects.toMatchObject({
    code: "signed_out",
  });

  const refused = { code: "invalid", collection: "partners" };
  for (const attempt of [
    () => site.get("walks", id, { include: ["partner"] }, tom),
    () => site.list("walks", { where: { partner: { name: "St Mary's" } } }, tom),
    () => site.list("walks", { where: { or: [{ partner: { name: "St Mary's" } }] } }, tom),
    () => site.get("partners", partner.id, {}, tom),
    () => site.list("partners", {}, tom),
    () => site.create("partners", { name: "x" }, tom),
    () => site.count("partners", {}, tom),
  ])
    await expect(attempt()).rejects.toMatchObject(refused);

  await assign("tom@home.example");
  expect(await site.get("pets", rex.id, {}, signedInAs(ashaId))).toBeNull();
  expect(await site.get("walks", id, asked, tom)).toMatchObject({ pet: { name: "Rex" } });

  expect(await site.count("walks", byPet, tom)).toBe(1);
  expect((await site.list("walks", byPet, tom)).items).toMatchObject([{ id }]);
  const shared = await site.get("partners", partner.id, { withPrivate: true });
  const {
    $link: { token },
  } = linkOf(shared?.link);
  expect(await site.get("partners", { link: token }, {}, signedInAs(null))).toMatchObject({
    name: "St Mary's",
  });
});

it("lets the people whom a record names in readers read it, and only its owner write it", async () => {
  const cookId = { kind: "account" } as const;
  const site = await openSite(
    siteOf({
      meals: collection(
        "records",
        {
          day: { kind: "date" },
          cookId,
          note: { kind: "text", private: true, optional: true },
          link: { kind: "privateLink", path: "/meals/$token" },
        },
        { owned: true, unique: [["accountId", "day"]], readers: ["cookId"] },
      ),
      shifts: collection("records", { cookId }, { readers: ["cookId"] }),
      plates: collection(
        "records",
        { mealId: { kind: "reference", to: "meals" }, cookId },
        { readers: ["cookId"] },
      ),
      remarks: collection(
        "records",
        { mealId: { kind: "reference", to: "meals" } },
        { owned: true },
      ),
    }),
  );
  const ashaId = await site.account("asha");
  const tomId = await site.account("tom");
  const eveId = await site.account("eve");
  const [asha, tom, eve] = [signedInAs(ashaId), signedInAs(tomId), signedInAs(eveId)];
  const day = "2027-01-01";
  const meal = await site.create("meals", { day, cookId: tomId, note: "No nuts" }, asha);
  await site.create("meals", { day, cookId: ashaId }, tom);

  const opened = { withPrivate: true } as const;
  expect(await site.get("meals", meal.id, opened, tom)).toMatchObject({
    opened: true,
    note: "No nuts",
    // With it, he could still read the meal once he isn't its cook any more.
    link: null,
  });
  expect(await site.get("meals", meal.id, opened, asha)).toMatchObject({
    link: { $link: { url: expect.stringContaining("/meals/") } },
  });
  expect((await site.list("meals", {}, tom)).items).toHaveLength(2);
  expect(await site.count("meals", {}, eve)).toBe(0);
  expect(await site.get("meals", meal.id, {}, eve)).toBeNull();
  // By a day, everybody means their own.
  expect(await site.get("meals", { day }, {}, tom)).toMatchObject({ accountId: tomId });
  const change = { collection: "meals", id: meal.id, if: null } as const;
  for (const write of [
    { ...change, change: "update", values: { note: "x" } },
    { ...change, change: "delete" },
  ] as const)
    await expect(site.write([write], tom)).rejects.toMatchObject({ code: "not_found" });

  // He may point at what he reads, and Eve can't.
  await site.create("remarks", { mealId: meal.id }, tom);
  await expect(site.create("remarks", { mealId: meal.id }, eve)).rejects.toMatchObject({
    code: "invalid",
    fields: ["mealId"],
  });

  // Whoever gives Tom another address could read them as him, so they need to see them in Studio.
  expect(
    (await site.during(tell(accounts, "opens", { account: tomId, proven: null }))).flat(),
  ).toMatchObject([{ needs: "meals.read" }, { needs: "remarks.read" }]);

  await site.create("plates", { mealId: meal.id, cookId: eveId });
  const [plate] = (await site.list("plates", { include: ["meal"] }, eve)).items;
  expect(plate).toMatchObject({ mealId: meal.id, meal: null });
  await site.create("shifts", { cookId: tomId });
  expect((await site.list("shifts", {}, tom)).items).toHaveLength(1);
  await expect(site.create("shifts", { cookId: tomId }, tom)).rejects.toMatchObject({
    code: "invalid",
    collection: "shifts",
  });
});

it("follows whenDeleted, and stops at a record that something still needs", async () => {
  const to = (target: string, whenDeleted: "refuse" | "delete" | "clear") =>
    ({ kind: "reference", to: target, whenDeleted, optional: true }) as const;
  const site = await openSite(
    siteOf({
      rooms: collection("records", { name: text }),
      threads: collection("records", { roomId: to("rooms", "delete") }),
      replies: collection("records", {
        threadId: to("threads", "delete"),
        answersId: to("replies", "delete"),
      }),
      pins: collection("records", {
        threadIds: {
          kind: "reference",
          to: "threads",
          many: true,
          optional: true,
          whenDeleted: "clear",
        },
        roomId: to("rooms", "clear"),
      }),
      bills: collection("records", { replyId: to("replies", "refuse") }),
    }),
  );
  const make = async (name: string, values: Record<string, string | string[]>) =>
    (await site.create(name, values)).id;
  const room = await make("rooms", { name: "Hall" });
  const thread = await make("threads", { roomId: room });
  const other = await make("threads", {});
  const reply = await make("replies", { threadId: thread });
  // It hangs on the thread only through two others.
  const deep = await make("replies", { answersId: await make("replies", { answersId: reply }) });
  const pin = await make("pins", { threadIds: [thread, other], roomId: room });
  const bill = await make("bills", { replyId: deep });

  await expect(site.delete("rooms", room)).rejects.toMatchObject({
    code: "in_use",
    collection: "bills",
    fields: ["replyId"],
  });
  expect((await site.list("replies")).items).toHaveLength(3);

  await site.write([
    { change: "delete", collection: "rooms", id: room, if: null },
    { change: "delete", collection: "bills", id: bill, if: null },
  ]);
  expect((await site.list("replies")).items).toEqual([]);
  expect((await site.list("threads")).items).toMatchObject([{ id: other }]);
  expect(await site.get("pins", pin)).toMatchObject({ threadIds: [other], roomId: null });
  await expect(site.create("threads", { roomId: room })).rejects.toMatchObject({
    code: "invalid",
    fields: ["roomId"],
  });
});

it("delivers the accepted form and its photo once and rejects answers to a removed question", async () => {
  const enquiries = collection(
    "form",
    {
      email: { kind: "text", format: "email" },
      photo: { kind: "image", private: true, optional: true },
    },
    { staffQuestions: true },
  );
  const definition = siteOf({ enquiries });
  const site = await openSite({
    ...definition,
    handlers: { ...definition.handlers, events: [{ event: "form.submitted", name: "Follow up" }] },
  });
  const form = { collection: "enquiries" };
  const question = { id: "why", field: { kind: "text" as const, label: "Why?" } };
  const { revision } = await site.staff("records.save_questions", {
    ...form,
    questions: [question],
    revision: null,
  });
  const values = {
    email: "a@example.com",
    photo: photo("me.png"),
    "pakshi.question-revision": revision,
    "answers.why": "To learn",
  };
  const invalid = await site.submit("enquiries", { ...values, email: "nobody" });
  expect(invalid.status).toBe(422);
  expect(await invalid.json()).toMatchObject({ errors: { email: expect.any(String) } });
  await site.settle();
  expect(site.events).toEqual([]);
  expect((await site.submit("enquiries", values)).status).toBe(200);
  const updated = await site.staff("records.save_questions", {
    ...form,
    questions: [{ id: "where", field: { kind: "text", label: "Where?" } }],
    revision,
  });
  const outdated = await site.submit("enquiries", values);
  expect(outdated.status).toBe(409);
  const unknown = await site.submit("enquiries", {
    ...values,
    "pakshi.question-revision": updated.revision,
  });
  expect(unknown.status).toBe(422);
  expect(await unknown.json()).toMatchObject({ errors: { "answers.why": expect.any(String) } });
  await site.settle();
  const { items } = await site.list("enquiries");
  const expected = { email: "a@example.com", answers: [{ question: "Why?", answer: "To learn" }] };
  expect(items).toMatchObject([expected]);
  expect(items[0]).not.toHaveProperty("photo");
  expect(site.events).toMatchObject([
    {
      name: "form.submitted",
      event: {
        collection: "enquiries",
        record: { ...expected, id: items[0]?.id, photo: { $image: { width: 1, height: 2 } } },
      },
    },
  ]);
});

it("keeps what was deleted for 30 days, and then nothing of it", async () => {
  const site = await openSite(
    siteOf({
      photos: collection("records", { name: text, photo: { kind: "image" } }),
      notes: collection("records", { name: text }),
    }),
  );
  const saved = await site.create(
    "photos",
    { name: "Reef", photo: { $file: 0 } },
    { files: [photo("a.png")] },
  );
  const { id } = saved;
  const fileId = imageOf(saved.photo).$image.id;
  const cleanUp = () => site.runJob("data.tidy", {});
  const notes = Array.from({ length: 100 }, () => creating("notes", { name: "Staff note" }));
  await site.write(notes);
  await site.write(
    notes.map(({ id }) => ({ change: "delete", collection: "notes", id, if: null })),
  );
  // Nobody finishes this payment, and nobody ever writes to the collection again.
  const held = { collection: "notes", id: "held", accountId: null, paymentId: "p" };
  const until = Date.parse("2027-01-01T01:00:00Z");
  await site.hold([{ ...held, values: { name: "Asha" } }], until, "a");
  await site.update("photos", id, { name: "Lagoon" });
  await site.delete("photos", id);
  expect(await site.get("photos", id)).toBeNull();
  await site.release(siteOf({ photos: collection("records", { name: text }) }));
  site.clock.now = Date.parse("2027-01-30T00:00:00Z");
  await cleanUp();
  expect(await site.usersOf(fileId)).toMatchObject([{ owner: { collection: "photos" } }]);
  const item = { collection: "photos", id };
  expect(await site.staff("records.open", item)).toMatchObject({
    record: { deletedAt: expect.any(Number) },
  });
  site.clock.now = Date.parse("2027-02-01T00:00:00Z");
  await cleanUp();
  expect(await site.usersOf(fileId)).toEqual([]);
  await expect(site.staff("records.bring_back", item)).rejects.toMatchObject({ code: "not_found" });
  await site.release(siteOf({ notes: collection("records", { name: text }) }));
  const deleted = await site.staff("records.list", {
    collection: "notes",
    show: "deleted",
    where: {},
    orderBy: [],
    search: null,
    cursor: null,
    limit: 10,
  });
  expect(deleted.items).toEqual([]);
  await expect(
    site.during(
      ask(records, "keep", { records: [{ collection: "notes", id: "held" }], hold: null }),
    ),
  ).rejects.toMatchObject({ code: "not_found" });
});

it("restores a trashed photo with its original file before the retention period ends", async () => {
  const site = await openSite(
    siteOf({ photos: collection("records", { photo: { kind: "image" } }) }),
  );
  const saved = await site.create(
    "photos",
    { photo: { $file: 0 } },
    { files: [photo("reef.png")] },
  );
  await site.delete("photos", saved.id);
  site.clock.now += 29 * 86_400_000;
  await site.runJob("data.tidy", {});
  await site.staff("records.bring_back", { collection: "photos", id: saved.id });
  expect(await site.get("photos", saved.id)).toMatchObject({ photo: imageOf(saved.photo) });
});

it("keeps the original photo on rollback and the last replacement after cleanup", async () => {
  const seats = collection(
    "records",
    { seat: text, photo: { kind: "image" } },
    { unique: [["seat"]] },
  );
  const site = await openSite(siteOf({ seats }));
  const replace = (file: number): Change => ({
    change: "upsert",
    collection: "seats",
    id: crypto.randomUUID(),
    key: { seat: "A1" },
    values: { photo: { $file: file } },
  });
  const [first] = await site.write([replace(0)], { files: [photo("original.png")] });
  const original = imageOf(first?.photo);
  const files = [photo("intermediate.png"), photo("final.png")];
  const conflict = creating("seats", { seat: "A1", photo: { $file: 0 } });
  await expect(site.write([replace(0), conflict], { files })).rejects.toMatchObject({
    code: "duplicate",
  });
  expect(await site.get("seats", { seat: "A1" })).toMatchObject({ id: first?.id, photo: original });
  expect(await site.usersOf(original.$image.id)).toMatchObject([
    { owner: { collection: "seats" } },
  ]);

  const [, last] = await site.write([replace(0), replace(1)], { files });
  const final = imageOf(last?.photo);
  expect(final).not.toEqual(original);
  expect(await site.usersOf(original.$image.id)).toEqual([]);
  expect(await site.usersOf(final.$image.id)).toMatchObject([{ owner: { collection: "seats" } }]);
  site.clock.now += 2 * 86_400_000;
  await site.runJob("files.clean_up", {});
  expect(await site.get("seats", { seat: "A1" })).toMatchObject({ id: first?.id, photo: final });
  expect(await site.file(final.$image.id)).toMatchObject({
    name: "final.png",
    width: 1,
    height: 2,
  });
});

it("lets a visitor name only what is their own", async () => {
  const pets = collection("records", { name: text }, { owned: true });
  const vets = collection("records", { name: text });
  const visits = collection(
    "records",
    {
      petId: { kind: "reference", to: "pets" },
      friendIds: { kind: "reference", to: "pets", many: true, optional: true },
      vetId: { kind: "reference", to: "vets", optional: true },
      scan: { kind: "file", optional: true },
      portrait: { kind: "image", optional: true },
      report: {
        kind: "richText",
        optional: true,
        blocks: { friend: { petId: { kind: "reference", to: "pets" } } },
      },
      kit: { kind: "group", fields: { petId: { kind: "reference", to: "pets" } }, optional: true },
      walks: {
        kind: "list",
        optional: true,
        fields: { petIds: { kind: "reference", to: "pets", many: true } },
      },
    },
    { owned: true },
  );
  const claims = collection("form", { petId: { kind: "reference", to: "pets" } });
  const site = await openSite(siteOf({ pets, vets, visits, claims }));
  const tomId = await site.account("tom");
  const [asha, tom] = [signedInAs(await site.account("asha")), signedInAs(tomId)];
  const rex = await site.create("pets", { name: "Rex, 12 High St" }, asha);
  const milo = await site.create("pets", { name: "Milo" }, tom);
  const vet = await site.create("vets", { name: "Dr Rao" });
  const upload = { files: [new File(["x"], "passport.pdf"), photo("rex.png")] };
  const own = await site.create(
    "visits",
    { petId: rex.id, scan: { $file: 0 }, portrait: { $file: 1 } },
    { ...asha, ...upload },
  );
  const scan = Schema.decodeUnknownSync(
    Schema.Struct({ $stored: Schema.Struct({ id: Schema.String }) }),
  )(own.scan);

  // It sounds the same as for a pet that doesn't exist, so nobody learns that this one does.
  const gone = await site.create("visits", { petId: "gone" }, tom).catch((error: Error) => error);
  expect(gone).toMatchObject({ code: "invalid", fields: ["petId"] });
  await expect(site.create("visits", { petId: rex.id }, tom)).rejects.toEqual(gone);
  await expect(
    site.create("visits", { petId: milo.id, friendIds: [rex.id] }, tom),
  ).rejects.toMatchObject({ code: "invalid", fields: ["friendIds"] });
  await expect(site.create("visits", { petId: milo.id, scan }, tom)).rejects.toMatchObject({
    code: "invalid",
    fields: ["scan"],
  });
  const withPicture = (id: string) => {
    const picture = { type: "image", attrs: { image: { $image: { id } } } };
    return { $text: { document: { type: "doc", content: [picture] }, plain: "" } };
  };
  const report = withPicture(imageOf(own.portrait).$image.id);
  await expect(site.create("visits", { petId: milo.id, report }, tom)).rejects.toMatchObject({
    code: "invalid",
    fields: ["report"],
  });
  await expect(
    site.create("visits", { petId: rex.id, report: withPicture(scan.$stored.id) }, asha),
  ).rejects.toMatchObject({ code: "invalid", fields: ["report"] });
  const repeat = await site.create(
    "visits",
    { petId: rex.id, friendIds: [rex.id], scan, report },
    asha,
  );
  expect(await site.get("visits", repeat.id, {}, asha)).toMatchObject({
    friendIds: [rex.id],
    scan,
    report,
  });
  const visit = await site.create("visits", { petId: milo.id, vetId: vet.id }, tom);
  expect(await site.get("visits", visit.id, {}, tom)).toMatchObject({ vetId: vet.id });
  const block = (petId: string) => ({
    type: "block",
    attrs: { id: "b1", block: "friend", values: { petId } },
  });
  const inside = (petId: string) => [
    { kit: { petId } },
    { walks: [{ petIds: [milo.id] }, { petIds: [milo.id, petId] }] },
    { report: { $text: { document: { type: "doc", content: [block(petId)] }, plain: "" } } },
  ];
  for (const values of [...inside(rex.id), ...inside("gone")])
    await expect(site.create("visits", { petId: milo.id, ...values }, tom)).rejects.toMatchObject({
      code: "invalid",
      fields: Object.keys(values),
    });
  for (const values of inside("gone"))
    await expect(
      site.create("visits", { accountId: tomId, petId: milo.id, ...values }),
    ).rejects.toMatchObject({ code: "invalid" });
  for (const values of inside(milo.id))
    await site.create("visits", { petId: milo.id, ...values }, tom);

  for (const who of [tom, signedInAs(null)]) {
    const response = await site.submit("claims", { petId: rex.id }, who);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ errors: { petId: expect.any(String) } });
  }
  expect((await site.submit("claims", { petId: milo.id }, tom)).status).toBe(200);
  expect((await site.list("claims")).items).toMatchObject([{ petId: milo.id }]);
  // The site's own code may join what belongs to two people.
  await site.update("visits", own.id, { friendIds: [milo.id] });
});

it("rejects a script link in a visitor report and keeps a web link", async () => {
  const visits = collection("records", { report: { kind: "richText" } }, { owned: true });
  const site = await openSite(siteOf({ visits }));
  const tom = signedInAs(await site.account("tom"));
  const leadingTo = (href: string) => {
    const words = { type: "text", text: "My pet", marks: [{ type: "link", attrs: { href } }] };
    const content = [{ type: "paragraph", content: [words] }];
    return { $text: { document: { type: "doc", content }, plain: "My pet" } };
  };
  await expect(
    site.create("visits", { report: leadingTo("javascript:alert(1)") }, tom),
  ).rejects.toMatchObject({ code: "invalid", fields: ["report"] });
  const report = leadingTo("https://vet.example");
  const { id } = await site.create("visits", { report }, tom);
  expect(await site.get("visits", id, {}, tom)).toHaveProperty(
    "report.$text.document.content.0.content.0.marks.0.attrs.href",
    { $path: "https://vet.example" },
  );
  expect(await site.count("visits", {}, tom)).toBe(1);
});

it("saves nothing for an account that is gone", async () => {
  const notes = collection("records", { body: text }, { owned: true });
  const site = await openSite(siteOf({ notes }));
  const accountId = await site.account("former");
  await site.people("accounts.delete_user", { userId: "former" });
  await expect(site.create("notes", { accountId, body: "Hello" })).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(
    site.create("notes", { body: "Hello" }, signedInAs(accountId)),
  ).rejects.toMatchObject({ code: "not_found" });
  expect((await site.list("notes")).items).toEqual([]);
});

it("forgets a record for good with what belongs to it, also one that was deleted before", async () => {
  const site = await openSite(
    siteOf({
      families: collection("records", { name: text }),
      parcels: collection("records", {
        familyId: { kind: "reference", to: "families", whenDeleted: "delete" },
      }),
      notes: collection("records", {
        familyId: { kind: "reference", to: "families", optional: true, whenDeleted: "clear" },
      }),
    }),
  );
  const add = async (name: string) => {
    const familyId = (await site.create("families", { name })).id;
    await site.create("parcels", { familyId });
    return familyId;
  };
  const left = async (collection: string) => {
    const deleted = await site.staff("records.list", {
      collection,
      show: "deleted",
      where: {},
      search: null,
      orderBy: [],
      limit: 10,
      cursor: null,
    });
    return (await site.count(collection)) + deleted.items.length;
  };
  const [okafor, mehta, lind] = [await add("Okafor"), await add("Mehta"), await add("Lind")];
  const note = (await site.create("notes", { familyId: okafor })).id;

  await site.delete("families", okafor, true);
  expect([await left("families"), await left("parcels")]).toEqual([2, 2]);
  expect(await site.get("notes", note)).toMatchObject({ familyId: null });

  await site.delete("families", mehta);
  expect([await left("families"), await left("parcels")]).toEqual([2, 2]);
  await site.delete("families", mehta, true);
  expect([await left("families"), await left("parcels")]).toEqual([1, 1]);
  await expect(site.delete("families", mehta, true)).rejects.toMatchObject({ code: "not_found" });
  expect(await site.get("families", lind)).toMatchObject({ name: "Lind" });
});

it("finds a unique phone number with or without the site's country code", async () => {
  const members = collection(
    "records",
    { phone: { kind: "text", format: "phone" } },
    { unique: [["phone"]] },
  );
  const site = await openSite(siteOf({ members }, { languages: ["en-GB", "fr"] }));
  const ana = await site.create("members", { phone: "07700 900123" });
  expect(await site.get("members", { phone: "+447700900123" })).toEqual(ana);
  expect(await site.get("members", { phone: "07700 900123" })).toEqual(ana);
  expect((await site.list("members", { where: { phone: "07700 900123" } })).items).toMatchObject([
    { id: ana.id },
  ]);
  await expect(site.create("members", { phone: "+44 7700 900123" })).rejects.toMatchObject({
    code: "duplicate",
    fields: ["phone"],
  });
});

it("finds an email however it was typed, and reads a list that nobody filled as an empty one", async () => {
  const site = await openSite(
    siteOf({
      members: collection(
        "records",
        {
          email: { kind: "text", format: "email" },
          visits: { kind: "list", optional: true, fields: { day: { kind: "date" } } },
        },
        { unique: [["email"]] },
      ),
    }),
  );
  const ana = await site.create("members", { email: "Ana@Example.com" });

  expect(ana).toMatchObject({ email: "ana@example.com", visits: [] });
  expect(await site.get("members", { email: "ANA@example.com" })).toMatchObject({ id: ana.id });
  const { items } = await site.list("members", { where: { email: "Ana@Example.COM" } });
  expect(items).toHaveLength(1);
  await expect(site.create("members", { email: "ana@EXAMPLE.com" })).rejects.toMatchObject({
    code: "duplicate",
    fields: ["email"],
  });
});

it("refuses a record that names an account which isn't there", async () => {
  const site = await openSite(
    siteOf({
      meals: collection(
        "records",
        { dish: text, cookId: { kind: "account" } },
        { unique: [["cookId"]] },
      ),
    }),
  );
  const tomId = await site.account("tom");
  const gone = { code: "not_found" };
  await expect(site.create("meals", { dish: "Dal", cookId: "nobody" })).rejects.toMatchObject(gone);
  const cookOf = (cookId: string): Change => ({
    change: "upsert",
    collection: "meals",
    id: crypto.randomUUID(),
    key: { cookId },
    values: { dish: "Dal" },
  });
  await expect(site.write([cookOf("nobody")])).rejects.toMatchObject(gone);

  const { id } = await site.create("meals", { dish: "Dal", cookId: tomId });
  await expect(site.update("meals", id, { cookId: "nobody" })).rejects.toMatchObject(gone);
  expect((await site.list("meals", { where: { cookId: tomId } })).items).toHaveLength(1);

  // Somebody who changes the dish sends the cook back as it was, also after the cook has left.
  await site.people("accounts.delete_user", { userId: "tom" });
  expect(await site.update("meals", id, { dish: "Sambar", cookId: tomId })).toMatchObject({
    dish: "Sambar",
    cookId: tomId,
  });
  await site.write([cookOf(tomId)]);
  expect(await site.get("meals", id)).toMatchObject({ dish: "Dal" });
});

it("keeps a group, an address and a JSON value whole, and never a part of the one before", async () => {
  const hours: Fields = {
    opens: { kind: "time" },
    closes: { kind: "time", optional: true },
    code: { kind: "text", private: true, optional: true },
    // Left out, it is what it was, so nobody has to send it.
    guarded: { kind: "boolean", private: true },
  };
  const site = await openSite(
    siteOf({
      shops: collection("records", {
        name: text,
        hours: { kind: "group", fields: hours },
        address: { kind: "address" },
        answer: { kind: "json", optional: true },
      }),
    }),
  );
  // A dollar means nothing in it, and an empty value is a value.
  const answer = { $json: { $date: "soon", score: null, by: { asha: 3 } } };
  const leeds = { line1: "1 The Headrow", city: "Leeds", postcode: "ls61ah", country: "GB" };
  const shop = await site.create("shops", {
    name: "Leeds",
    hours: { opens: "09:00", closes: "17:00", code: "1234", guarded: false },
    address: { ...leeds, line2: "Unit 4" },
    answer,
  });
  const whole = { name: "", line2: "", region: "", phone: "", ...leeds, postcode: "LS6 1AH" };
  expect(shop).toMatchObject({
    hours: { opens: "09:00", closes: "17:00" },
    address: {
      ...whole,
      line2: "Unit 4",
      lines: ["1 The Headrow", "Unit 4", "Leeds", "LS6 1AH", "United Kingdom"],
    },
    answer,
  });
  expect(shop).not.toHaveProperty("hours.code");

  // What was read can be sent back, with the lines that Pakshi wrote.
  const { address = null } = shop;
  // The site's code didn't read the code of the door, so it would lose it without knowing.
  await expect(site.update("shops", shop.id, { hours: { opens: "10:00" } })).rejects.toMatchObject({
    fields: ["hours"],
    code: "invalid",
    fix: expect.stringContaining("withPrivate: true"),
  });
  await site.update("shops", shop.id, {
    address,
    hours: { opens: "10:00", code: null },
    answer: { $json: {} },
  });
  expect((await site.get("shops", shop.id))?.address).toMatchObject({ line2: "Unit 4" });
  await site.update("shops", shop.id, { hours: { opens: "10:00" }, address: leeds });
  expect(await site.get("shops", shop.id, { withPrivate: true })).toMatchObject({
    hours: { opens: "10:00", closes: null, code: null },
    address: { ...whole, lines: ["1 The Headrow", "Leeds", "LS6 1AH", "United Kingdom"] },
  });
  expect((await site.get("shops", shop.id))?.answer).toEqual({ $json: {} });

  await expect(
    site.create("shops", {
      name: "Pune",
      hours: { closes: "17:00" },
      address: { line1: "12 MG Road", city: "", postcode: "41", country: "IN" },
    }),
  ).rejects.toMatchObject({
    code: "invalid",
    fields: ["hours", "address"],
    problems: [
      { path: "hours.opens" },
      { path: "address.city", label: "Address, Town or city" },
      { path: "address.postcode", label: "Address, PIN code" },
    ],
  });
});

it("sees a private value that the same batch has written, or emptied", async () => {
  const phone = { kind: "text", private: true, optional: true } as const;
  const shops = collection("records", {
    details: { kind: "group", fields: { town: text, phone } },
  });
  const site = await openSite(siteOf({ shops }));
  const change = (id: string, details: Row): Change => {
    const values = { details };
    return { change: "update", collection: "shops", id, values, if: null };
  };
  const made = (id: string) => creating("shops", { details: { town: "Leeds", phone: "0113" } }, id);
  await expect(site.write([made("one"), change("one", { town: "York" })])).rejects.toMatchObject({
    fields: ["details"],
    code: "invalid",
  });

  expect(await site.get("shops", "one")).toBeNull();
  await site.write([made("two")]);
  const emptied = change("two", { town: "Leeds", phone: null });
  await site.write([emptied, change("two", { town: "York" })]);
  expect(await site.get("shops", "two", { withPrivate: true })).toMatchObject({
    details: { town: "York", phone: null },
  });
});

it("keeps the private value of an item whose list somebody sends back as they read it", async () => {
  const doors: Fields[string] = {
    kind: "list",
    fields: { name: text, code: { kind: "text", private: true, optional: true } },
  };
  const site = await openSite(siteOf({ shops: collection("records", { doors }) }));
  const { id } = await site.create("shops", {
    doors: [
      { id: "front", name: "Front", code: "1234" },
      { id: "back", name: "Back" },
    ],
  });
  const write = (sent: Row[]) => site.update("shops", id, { doors: sent });
  await expect(
    write([
      { id: "back", name: "Yard" },
      { id: "front", name: "Street" },
    ]),
  ).rejects.toMatchObject({
    fields: ["doors"],
    code: "invalid",
  });
  expect(await site.get("shops", id, { withPrivate: true })).toMatchObject({
    doors: [
      { id: "front", name: "Front", code: "1234" },
      { id: "back", name: "Back" },
    ],
  });
  // A new door takes the place of the one with the code, which goes with all that it had.
  await write([{ name: "Side" }, { id: "back", name: "Yard" }]);
  const updated = await site.get("shops", id, { withPrivate: true });
  expect(updated).not.toHaveProperty("doors.0.code", "1234");
  expect(updated).toMatchObject({
    doors: [{ name: "Side" }, { id: "back", name: "Yard" }],
  });
});

it("keeps a deleted booking out of circulation until its required venue has a default", async () => {
  const bookings = (fields: Fields) =>
    siteOf({ bookings: collection("records", { name: text, ...fields }) });
  const site = await openSite(bookings({}));
  const { id } = await site.create("bookings", { name: "Asha" });
  await site.delete("bookings", id);
  const restore = () => site.staff("records.bring_back", { collection: "bookings", id });
  await site.release(bookings({ venue: text }));
  await expect(restore()).rejects.toMatchObject({ code: "invalid", fields: ["venue"] });
  expect(await site.get("bookings", id)).toBeNull();
  await site.release(bookings({ venue: { kind: "text", default: "Hall" } }));
  await restore();
  expect(await site.get("bookings", id)).toMatchObject({ name: "Asha", venue: "Hall" });
});

it("rejects a renamed reference to a record when the live target is now published content", async () => {
  const site = await openSite(
    siteOf({
      venues: collection("records", { name: text }),
      bookings: collection("records", { venueId: { kind: "reference", to: "venues" } }),
    }),
  );
  const venue = await site.create("venues", { name: "Town Hall" });
  await site.release(
    siteOf({
      venues: collection("content", { name: text }),
      bookings: collection("records", {
        hallId: { kind: "reference", to: "venues", renamedFrom: "venueId" },
      }),
    }),
  );
  await expect(
    site.create("bookings", { venueId: venue.id }, { release: 1 }),
  ).rejects.toMatchObject({
    code: "invalid",
    collection: "bookings",
    fields: ["hallId"],
  });
  expect(await site.count("bookings")).toBe(0);
});

it("stops an older release deleting a venue still in use through a new reference", async () => {
  const venues = collection("records", { name: text });
  const site = await openSite(siteOf({ venues }));
  const hall = await site.create("venues", { name: "Hall" });
  const garden = await site.create("venues", { name: "Garden" });
  await site.release(
    siteOf({
      venues,
      bookings: collection("records", { venueId: { kind: "reference", to: "venues" } }),
    }),
  );
  const booking = await site.create("bookings", { venueId: hall.id });
  const remove = (id: string) =>
    site.write([{ change: "delete", collection: "venues", id, if: null }], { release: 1 });
  await expect(remove(hall.id)).rejects.toMatchObject({
    code: "in_use",
    collection: "bookings",
    fields: ["venueId"],
  });
  expect(await site.get("venues", hall.id)).toEqual(hall);
  await remove(garden.id);
  expect(await site.get("venues", garden.id)).toBeNull();
  await site.delete("bookings", booking.id);
  await remove(hall.id);
  expect(await site.get("venues", hall.id)).toBeNull();
});

it("checks a new list of references before an older site deletes a venue", async () => {
  const venues = collection("records", { name: text });
  const site = await openSite(siteOf({ venues }));
  const hall = await site.create("venues", { name: "Hall" });
  await site.release(
    siteOf({
      venues,
      events: collection("records", {
        stops: { kind: "list", fields: { venueId: { kind: "reference", to: "venues" } } },
      }),
    }),
  );
  await site.create("events", { stops: [{ venueId: hall.id }] });
  await expect(
    site.write([{ change: "delete", collection: "venues", id: hall.id, if: null }], { release: 1 }),
  ).rejects.toMatchObject({
    code: "in_use",
    collection: "events",
    fields: ["stops"],
  });
  expect(await site.get("venues", hall.id)).toEqual(hall);
});
