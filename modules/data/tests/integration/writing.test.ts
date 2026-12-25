import { afterEach, expect, it, vi } from "vitest";

import type { Row } from "../../src/index.ts";
import { collection, creating, openSite, signedInAs, siteOf, text } from "../site.ts";

afterEach(() => vi.useRealTimers());

const stock = collection(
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
      fields: { size: { kind: "number" }, due: { kind: "datetime", optional: true } },
    },
  },
  { unique: [["name"]] },
);

it("returns what it saved, with defaults, and changes only what it is told to", async () => {
  const site = await openSite(siteOf({ stock }));
  const saved = await site.create("stock", {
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
  const changed = await site.update("stock", id, { left: { add: -4 }, note: "Low", parts: [] });
  expect(changed).toMatchObject({ ...expected, left: 6, note: "Low", parts: [] });
  expect(changed.version).not.toBe(saved.version);
  expect(await site.get("stock", { name: "Soap" })).toEqual(changed);
});

it("leaves nothing behind when one change of a batch is refused", async () => {
  const site = await openSite(siteOf({ stock }));
  const soap = (await site.create("stock", { name: "Soap", left: 3 })).id;
  const tea = (await site.create("stock", { name: "Tea", left: 1 })).id;
  const before = await site.list("stock");
  const take = (id: string, amount: number, condition: Row | null = null) =>
    ({
      change: "update",
      collection: "stock",
      mine: false,
      id,
      values: { left: { add: -amount } },
      if: condition,
    }) as const;
  const oil = creating("stock", { name: "Oil" });

  await expect(site.write([oil, take(soap, 1), take(tea, 2)])).rejects.toMatchObject({
    code: "out_of_range",
    collection: "stock",
    fields: ["left"],
    fix: expect.any(String),
  });
  await expect(
    site.write([oil, take(soap, 1), take(tea, 1, { name: "Coffee" })]),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(
    site.write([oil, take(soap, 1), creating("stock", { name: "Tea" })]),
  ).rejects.toMatchObject({ code: "duplicate", fields: ["name"] });
  await expect(site.write([oil, take("nobody", 1)])).rejects.toMatchObject({ code: "not_found" });
  await expect(site.write([oil, creating("stock", { left: 200 })])).rejects.toMatchObject({
    code: "invalid",
    fields: ["name", "left"],
  });
  expect(await site.list("stock")).toEqual(before);

  await site.write([oil, take(soap, 1), take(tea, 1)]);
  expect((await site.list("stock", { orderBy: [["name", "asc"]] })).items).toMatchObject([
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
  const vote = (account: string, choice: string) =>
    site.write(
      [
        {
          change: "upsert",
          collection: "votes",
          mine: true,
          id: crypto.randomUUID(),
          key: { day: "2027-01-01" },
          values: { choice },
        },
      ],
      signedInAs(account),
    );
  await Promise.all(
    Array.from({ length: 30 }, (_, index) => vote(index % 2 ? "asha" : "tom", `${index}`)),
  );
  const { items } = await site.list("votes");
  expect(items).toHaveLength(2);
  expect(new Set(items.map(({ accountId }) => accountId))).toEqual(new Set(["asha", "tom"]));
  await vote("asha", "last");
  expect(
    await site.get("votes", { day: "2027-01-01" }, { mine: true }, signedInAs("asha")),
  ).toMatchObject({ choice: "last" });
});

it("never lets a visitor reach the records of somebody else", async () => {
  const letters = collection("records", { email: text }, { owned: true, unique: [["email"]] });
  const site = await openSite(siteOf({ letters }));
  const asha = signedInAs("asha");
  const tom = signedInAs("tom");
  const { id } = await site.create("letters", { email: "a@example.com" }, asha);
  const change = { collection: "letters", mine: true, id, if: null } as const;
  await expect(
    site.write([{ ...change, change: "update", values: { email: "t@example.com" } }], tom),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(site.write([{ ...change, change: "delete" }], tom)).rejects.toMatchObject({
    code: "not_found",
  });
  const key = { email: "a@example.com" };
  await expect(
    site.write(
      [{ change: "upsert", collection: "letters", mine: true, id: "x", key, values: {} }],
      tom,
    ),
  ).rejects.toMatchObject({ code: "duplicate", fields: ["email"] });
  expect((await site.list("letters", { mine: true }, tom)).items).toEqual([]);
  expect((await site.list("letters", { mine: true }, asha)).items).toHaveLength(1);
  await expect(site.list("letters", { mine: true })).rejects.toMatchObject({ code: "signed_out" });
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
    { change: "delete", collection: "rooms", mine: false, id: room, if: null },
    { change: "delete", collection: "bills", mine: false, id: bill, if: null },
  ]);
  expect((await site.list("replies")).items).toEqual([]);
  expect((await site.list("threads")).items).toMatchObject([{ id: other }]);
  expect(await site.get("pins", pin)).toMatchObject({ threadIds: [other], roomId: null });
  await expect(site.create("threads", { roomId: room })).rejects.toMatchObject({
    code: "invalid",
    fields: ["roomId"],
  });
});

it("tells the site about a form with everything that was sent", async () => {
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
    handlers: { ...definition.handlers, events: ["form.submitted"] },
  });
  const saved = await site.create(
    "enquiries",
    { email: "a@example.com", photo: { $file: 0 }, answers: [{ question: "Why?", answer: "So" }] },
    { files: [new File(["x"], "me.png", { type: "image/png" })] },
  );
  expect(saved).not.toHaveProperty("photo");
  expect(site.queue).toMatchObject([
    {
      payload: {
        handler: "event:form.submitted",
        input: {
          collection: "enquiries",
          record: {
            ...saved,
            photo: { $image: { url: "/files/private/file-1", width: 40, height: 30 } },
          },
        },
      },
    },
  ]);
  await expect(site.create("enquiries", { email: "nobody" })).rejects.toMatchObject({
    code: "invalid",
    message: "enquiries.email needs an email address.",
  });
  expect(site.queue).toHaveLength(1);
});

it("keeps a deleted record and its files for 30 days", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
  const site = await openSite(
    siteOf({ photos: collection("records", { name: text, photo: { kind: "image" } }) }),
  );
  const { id } = await site.create(
    "photos",
    { name: "Reef", photo: { $file: 0 } },
    { files: [new File(["x"], "a.png", { type: "image/png" })] },
  );
  const cleanUp = () => site.runJob("data.tidy", {});
  await site.update("photos", id, { name: "Lagoon" });
  await site.delete("photos", id);
  expect(await site.get("photos", id)).toBeNull();
  vi.setSystemTime(new Date("2027-01-30T00:00:00Z"));
  await cleanUp();
  expect(site.fileUses.get(`${id}/photo`)).toEqual(["file-1"]);
  expect(await site.rows("SELECT id FROM records_photos")).toHaveLength(1);
  vi.setSystemTime(new Date("2027-02-01T00:00:00Z"));
  await cleanUp();
  expect(site.fileUses.get(`${id}/photo`)).toEqual([]);
  expect(await site.rows("SELECT id FROM records_photos")).toEqual([]);
});

it("keeps the file that an upsert saved, for a new record and for one that is there", async () => {
  const seats = collection(
    "records",
    { seat: text, photo: { kind: "image" } },
    { unique: [["seat"]] },
  );
  const site = await openSite(siteOf({ seats }));
  const upsert = async () => {
    const id = crypto.randomUUID();
    const values = { photo: { $file: 0 } };
    const [saved] = await site.write(
      [{ change: "upsert", collection: "seats", mine: false, id, key: { seat: "A1" }, values }],
      { files: [new File(["x"], "a.png", { type: "image/png" })] },
    );
    return saved;
  };
  const first = await upsert();
  expect(first).toMatchObject({ photo: { $image: { id: "file-1" } } });
  expect(site.fileUses.get(`${first?.id}/photo`)).toEqual(["file-1"]);
  expect(await upsert()).toMatchObject({ id: first?.id, photo: { $image: { id: "file-2" } } });
  expect(site.fileUses.get(`${first?.id}/photo`)).toEqual(["file-2"]);
});
