import type { Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { randomFrom } from "../random.ts";
import {
  type Asker,
  collection,
  creating,
  linkOf,
  photo,
  openSite,
  signedInAs,
  siteOf,
  text,
} from "../site.ts";

it("leaves private fields out of every answer until somebody asks", async () => {
  const secret = { kind: "text", private: true, optional: true } as const;
  const site = await openSite(
    siteOf({
      talks: collection("records", {
        title: text,
        video: { kind: "file", private: true },
        fee: { kind: "number", private: true, default: 3 },
        parts: { kind: "list", fields: { name: text, note: secret } },
        sections: { kind: "blocks", types: { quote: { words: text, source: secret } } },
        link: { kind: "privateLink", path: "/talks/$token" },
      }),
      notes: collection("records", { talkId: { kind: "reference", to: "talks" } }),
    }),
  );
  const upload = { files: [new File(["x"], "a.mp4", { type: "video/mp4" })] };
  const values = {
    title: "Breath",
    video: { $file: 0 },
    parts: [{ name: "One", note: "hidden" }],
    sections: [{ type: "quote", words: "Slowly", source: "hidden" }],
  };
  const created = await site.create("talks", values, upload);
  const { id } = created;
  await site.create("notes", { talkId: id });
  const asked = await site.get("talks", id, { withPrivate: true });
  expect(asked).toMatchObject({
    video: { $stored: { name: "a.mp4", url: expect.any(String) } },
    parts: [{ note: "hidden" }],
    sections: [{ source: "hidden" }],
    link: { $link: { token: expect.any(String) } },
  });

  const [included] = (await site.list("notes", { include: ["talk"] })).items;
  const answers = [
    created,
    await site.update("talks", id, { title: "Breathing" }),
    await site.get("talks", id),
    ...(await site.list("talks")).items,
    included?.talk,
  ];
  expect(answers).toHaveLength(5);
  for (const answer of answers) {
    expect(answer).toMatchObject({ id, parts: [{ name: "One" }], sections: [{ words: "Slowly" }] });
    for (const field of ["fee", "video", "parts.0.note", "sections.0.source", "link.$link"])
      expect(answer).not.toHaveProperty(field);
  }

  // A page can go to the browser with its cursor, which says where the next one starts.
  const byFee = { orderBy: [["fee", "desc"]] } as const;
  await expect(site.list("talks", byFee)).rejects.toMatchObject({
    code: "invalid",
    fields: ["fee"],
  });
  expect((await site.list("talks", { ...byFee, withPrivate: true })).items).toHaveLength(1);
});

it("brings only what select names, with what include and the address of a page need", async () => {
  const site = await openSite(
    siteOf({
      teachers: collection("content", { name: text }),
      courses: collection(
        "content",
        {
          title: text,
          slug: { kind: "slug", from: "title" },
          about: { kind: "text", optional: true },
          code: { kind: "text", private: true, optional: true },
          steps: { kind: "list", fields: { name: text } },
          teacherId: { kind: "reference", to: "teachers" },
        },
        { path: "/courses/$slug" },
      ),
    }),
  );
  const add = async (name: string, id: string, values: Record<string, Json>) => {
    const entry = { collection: name, id };
    const draft = { ...entry, language: "en", seo: null, values, revision: null };
    const { revision } = await site.staff("content.save_draft", draft);
    await site.staff("content.publish", { ...entry, languages: ["en"], revision });
  };
  await add("teachers", "asha", { name: "Asha" });
  const steps = [{ id: "1", name: "Breathe" }];
  await add("courses", "yoga", {
    title: "Yoga",
    about: "Slow",
    code: "1",
    steps,
    teacherId: "asha",
  });

  const listed = async (select: readonly string[], include: readonly string[] = []) =>
    (await site.list("courses", { select, include })).items;
  expect(await listed(["title", "url"])).toEqual([
    { id: "yoga", title: "Yoga", url: { $path: "/courses/yoga" } },
  ]);
  expect(await listed(["steps"])).toEqual([{ id: "yoga", steps }]);
  expect(await listed(["title"], ["teacher"])).toEqual([
    { id: "yoga", title: "Yoga", teacher: expect.objectContaining({ name: "Asha" }) },
  ]);
  expect(await site.get("courses", "yoga", { select: ["code"], withPrivate: true })).toEqual({
    id: "yoga",
    opened: true,
    code: "1",
  });
  expect(await site.get("courses", "yoga", { select: ["seo"] })).toMatchObject({
    seo: { title: expect.stringContaining("Yoga") },
  });
  for (const select of [["code"], ["titel"]])
    await expect(listed(select)).rejects.toMatchObject({ code: "invalid" });
});

async function bookings() {
  const money = (minor: number, currency: string) => ({ $money: [minor, currency] });
  const siteWith = (currencies: readonly string[]) =>
    siteOf(
      {
        bookings: collection(
          "records",
          {
            status: { kind: "select", options: ["booked", "cancelled"] },
            at: { kind: "datetime", optional: true },
            day: { kind: "date" },
            paid: { kind: "money", currency: "GBP", optional: true },
            tip: { kind: "amount", currencies, optional: true },
            cost: { kind: "number", private: true, default: 2 },
          },
          { owned: true },
        ),
      },
      { timeZone: "Europe/London" },
    );
  const site = await openSite(siteWith(["GBP", "EUR"]));
  const tomId = await site.account("tom");
  const [asha, tom] = [signedInAs(await site.account("asha")), signedInAs(tomId)];
  const book = (at: string | null, more: Record<string, Json>, who = asha) =>
    site.create(
      "bookings",
      { status: "booked", at: at === null ? null : { $date: at }, day: "2027-03-28", ...more },
      who,
    );
  // It is April there an hour before midnight in Greenwich, because the clocks changed on 28 March.
  await book("2027-03-31T23:30:00.000Z", { paid: money(1000, "GBP"), tip: money(100, "EUR") });
  // And January, because they haven't yet.
  await book("2027-01-31T23:30:00.000Z", { paid: money(500, "GBP"), tip: money(50, "GBP") });
  await book("2027-04-02T10:00:00.000Z", { status: "cancelled", tip: money(25, "EUR") });
  await book(null, { paid: money(70, "GBP"), day: "2027-03-29" }, tom);

  return { site, siteWith, money, tom, tomId };
}

it("groups bookings by London months and Monday weeks across the clock change", async () => {
  const { site, money } = await bookings();
  expect(await site.tally({ by: [{ part: "month", of: "at" }], sum: "paid" })).toEqual([
    { group: { month: null }, count: 1, sum: money(70, "GBP") },
    { group: { month: "2027-01" }, count: 1, sum: money(500, "GBP") },
    { group: { month: "2027-04" }, count: 2, sum: money(1000, "GBP") },
  ]);
  // A Sunday belongs to the week of the Monday before.
  const weeks = await site.tally({ by: [{ part: "week", of: "day" }, "status"], sum: null });
  expect(weeks.map(({ group, count }) => [group["week"], group["status"], count])).toEqual([
    ["2027-03-22", "booked", 2],
    ["2027-03-22", "cancelled", 1],
    ["2027-03-29", "booked", 1],
  ]);
});

it("includes tips in retired currencies and reports zero for an empty group", async () => {
  const { site, siteWith, money } = await bookings();
  expect(await site.tally({ sum: "tip" })).toEqual([
    { group: {}, count: 4, sum: [money(50, "GBP"), money(125, "EUR")] },
  ]);
  expect(await site.tally({ sum: "paid", where: { status: "none" } })).toEqual([
    { group: {}, count: 0, sum: money(0, "GBP") },
  ]);
  expect(await site.tally({ sum: "tip", where: { status: "none" } })).toEqual([
    { group: {}, count: 0, sum: [] },
  ]);

  await site.release(siteWith(["GBP"]));
  expect(await site.tally({ sum: "tip" })).toMatchObject([
    { sum: [money(50, "GBP"), money(125, "EUR")] },
  ]);
});

it("limits booking totals to the visitor and refuses sums of unreadable fields", async () => {
  const { site, tom, tomId, money } = await bookings();
  // A visitor adds up only their own.
  expect(await site.tally({ by: ["accountId"], sum: "paid" }, tom)).toEqual([
    { group: { accountId: tomId }, count: 1, sum: money(70, "GBP") },
  ]);
  await expect(site.tally({ sum: "cost" })).rejects.toMatchObject({ fields: ["cost"] });
  expect(await site.tally({ sum: "cost", withPrivate: true })).toMatchObject([{ sum: 8 }]);
  for (const by of [
    ["at"],
    ["status", "status"],
    [{ part: "month", of: "status" }],
    ["stauts"],
  ] as const)
    await expect(site.tally({ by })).rejects.toMatchObject({ code: "invalid" });
});

it("withdraws private course videos from lists and direct reads when a grant ends", async () => {
  const site = await openSite(
    siteOf({
      courses: collection("content", { title: text, video: { kind: "text", private: true } }),
    }),
  );
  for (const title of ["Raga", "Rhythm"]) {
    const entry = { collection: "courses", id: title };
    const values = { title, video: `film of ${title}` };
    const { revision } = await site.staff("content.save_draft", {
      ...entry,
      language: "en",
      seo: null,
      values,
      revision: null,
    });
    await site.staff("content.publish", { ...entry, languages: ["en"], revision });
  }
  const accountId = await site.account("asha");
  const asha = signedInAs(accountId);
  const grant = { accountId, opens: { courses: "Raga" } };
  await site.people("access.give", { ...grant, until: null });
  const asked = { withPrivate: true, orderBy: [["title", "asc"]] } as const;
  const opened = async (asker = asha) =>
    (await site.list("courses", asked, asker)).items.map((one) => [one.opened, one.video]);

  expect(await opened()).toEqual([
    [true, "film of Raga"],
    [false, undefined],
  ]);
  expect(await opened(signedInAs(null))).toEqual([
    [false, undefined],
    [false, undefined],
  ]);
  expect(await site.get("courses", "Rhythm", { withPrivate: true })).toMatchObject({
    opened: true,
    video: "film of Rhythm",
  });
  expect(await site.get("courses", "Raga", {}, asha)).not.toHaveProperty("opened");
  await expect(
    site.list("courses", { withPrivate: true, orderBy: [["video", "asc"]] }, asha),
  ).rejects.toMatchObject({ code: "invalid", fields: ["video"] });

  await site.people("access.end", grant);
  expect(await opened()).toEqual([
    [false, undefined],
    [false, undefined],
  ]);
  const revoked = await site.get("courses", "Raga", { withPrivate: true }, asha);
  expect(revoked).toMatchObject({ title: "Raga", opened: false });
  expect(revoked).not.toHaveProperty("video");
});

it("gives the owner the room code but keeps it off a shared booking link", async () => {
  const site = await openSite(
    siteOf({
      stays: collection(
        "records",
        {
          room: text,
          code: { kind: "text", private: true },
          link: { kind: "privateLink", path: "/stays/$token" },
        },
        { owned: true },
      ),
    }),
  );
  const asha = signedInAs(await site.account("asha"));
  await site.create("stays", { room: "Loft", code: "4711" }, asha);
  const [stay] = (await site.list("stays", { withPrivate: true }, asha)).items;
  expect(stay).toMatchObject({ opened: true, code: "4711" });
  const { $link } = linkOf(stay?.link);
  // Whoever holds the link reads the record, and none of what it keeps private.
  const byLink = { link: $link.token };
  const guest = await site.get(
    "stays",
    byLink,
    { withPrivate: true },
    signedInAs(await site.account("tom")),
  );
  expect(guest).toMatchObject({ opened: false, room: "Loft" });
  expect(guest).not.toHaveProperty("code");
  expect(guest).not.toHaveProperty("link");
});

it("turns every page once while others add records, in any order", async () => {
  const random = randomFrom(7);
  const site = await openSite(
    siteOf({
      items: collection(
        "records",
        {
          size: { kind: "number", optional: true },
          color: { kind: "select", options: ["red", "green", "blue"], optional: true },
          name: text,
        },
        { indexes: [["color", "size"]] },
      ),
    }),
  );
  const anyItem = () => ({
    size: random.chance(0.2) ? null : random.below(6),
    color: random.chance(0.2) ? null : random.pick(["red", "green", "blue"]),
    name: random.pick(["Ash", "ash tree", "Oak"]),
  });
  const all: Row[] = [];
  const add = async () => all.push(await site.create("items", anyItem()));
  for (let number = 0; number < 40; number += 1) await add();

  const number = (value: Json | undefined) => (value === null ? NaN : Number(value));
  const filters: { where: Row; keeps: (item: Row) => boolean }[] = [
    { where: {}, keeps: () => true },
    { where: { color: "red" }, keeps: ({ color }) => color === "red" },
    { where: { color: { not: "red" } }, keeps: ({ color }) => color !== "red" },
    { where: { color: null }, keeps: ({ color }) => color === null },
    {
      where: { size: { gte: 2, lt: 5 }, color: { not: null } },
      keeps: ({ size, color }) => number(size) >= 2 && number(size) < 5 && color !== null,
    },
    {
      where: { color: { notIn: ["red", "blue"] } },
      keeps: ({ color }) => color !== null && color !== "red" && color !== "blue",
    },
    {
      where: { color: { in: ["red", "blue"] }, name: { contains: "ASH" } },
      keeps: ({ color, name }) =>
        (color === "red" || color === "blue") && JSON.stringify(name).toLowerCase().includes("ash"),
    },
  ];
  const orders = [
    [],
    [["size", "asc"]],
    [
      ["color", "desc"],
      ["size", "asc"],
    ],
    [["size", "desc"]],
  ] as const;
  for (const { where, keeps } of filters)
    for (const orderBy of orders) {
      const before = all.filter(keeps).map(({ id }) => id);
      const seen: Row[] = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof site.list>> = await site.list("items", {
          where,
          orderBy: orderBy.map(([name, direction]) => [name, direction] as const),
          limit: 7,
          cursor,
        });
        seen.push(...page.items);
        cursor = page.nextCursor;
        await add();
      } while (cursor !== null);
      const ids = seen.map(({ id }) => id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(before.filter((id) => !ids.includes(id))).toEqual([]);
      expect(seen.filter((item) => !keeps(item))).toEqual([]);
      for (const color of orderBy.length === 2 ? ["red", "green", "blue", null] : []) {
        const sizes = seen.filter((item) => item.color === color).map((item) => sortKey(item.size));
        expect(sizes).toEqual(sizes.toSorted());
      }
      const [name, direction] = orderBy[0] ?? ["createdAt", "desc"];
      const keys = seen.map((item) => sortKey(item[name]));
      const sorted = keys.toSorted((a, b) => (a < b ? -1 : Number(a > b)));
      expect(keys).toEqual(direction === "asc" ? sorted : sorted.toReversed());
    }

  // The time of a filter such as "still to come" is another one on each page.
  const since = (minutes: number) => ({
    limit: 30,
    where: {
      createdAt: { gt: { $date: new Date(site.clock.now - minutes * 60_000).toISOString() } },
    },
  });
  const start = await site.list("items", since(60));
  const next = await site.list("items", { ...since(59), cursor: start.nextCursor });
  const both = [...start.items, ...next.items].map(({ id }) => id);
  expect(new Set(both).size).toBe(60);

  await expect(site.list("items", { where: { colour: "red" } })).rejects.toMatchObject({
    code: "invalid",
    fields: ["colour"],
  });
});
/** Empty values come first, and the rest compare as text of the same length. */
const sortKey = (value: Json | undefined) =>
  value === null || value === undefined ? "" : JSON.stringify(value);

it("brings what references point at, and null for what is gone", async () => {
  const site = await openSite(
    siteOf({
      authors: collection("content", { name: text }),
      books: collection(
        "records",
        {
          authorId: { kind: "reference", to: "authors" },
          sequelIds: {
            kind: "reference",
            to: "books",
            many: true,
            whenDeleted: "clear",
            optional: true,
          },
        },
        { owned: true },
      ),
    }),
  );
  const author = await site.staff("content.save_draft", {
    collection: "authors",
    id: "a",
    language: "en",
    seo: null,
    values: { name: "Rumi" },
    revision: null,
  });
  const accountId = await site.account("asha");
  const asha = signedInAs(accountId);
  const add = (values: Row) => site.create("books", values, asha);
  await expect(add({ authorId: "a" })).rejects.toMatchObject({
    code: "invalid",
    fields: ["authorId"],
  });
  const target = { collection: "authors", id: "a", languages: ["en"] };
  const published = await site.staff("content.publish", { ...target, revision: author.revision });
  const second = await add({ authorId: "a" });
  const first = await add({ authorId: "a", sequelIds: [second.id] });

  const include = ["author", "sequels", "account"];
  expect(await site.get("books", first.id, { include })).toMatchObject({
    authorId: "a",
    author: { name: "Rumi", languages: ["en"] },
    sequels: [{ id: second.id, authorId: "a" }],
    account: { id: accountId, name: "asha" },
  });
  await site.staff("content.unpublish", { ...target, revision: published.revision });
  expect(await site.get("books", first.id, { include })).toMatchObject({
    authorId: "a",
    author: null,
  });
  await expect(site.get("books", first.id, { include: ["writer"] })).rejects.toMatchObject({
    code: "invalid",
  });
});

it("brings transcripts only in get, and pictures wherever they are in a text", async () => {
  const site = await openSite(
    siteOf({
      talks: collection("records", {
        title: text,
        slug: { kind: "slug", from: "title" },
        transcript: { kind: "transcript" },
        clips: { kind: "list", fields: { said: { kind: "transcript" } } },
        body: { kind: "richText", blocks: { photo: { photo: { kind: "image" } } } },
      }),
    }),
  );
  const document = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Sit " },
          { type: "text", text: "down." },
        ],
      },
      { type: "block", attrs: { id: "one", block: "photo", values: { photo: { $file: 1 } } } },
      { type: "paragraph", content: [{ type: "text", text: "Breathe." }] },
    ],
  };
  const subtitles =
    "1\r\n00:00:01,500 --> 00:00:03,000\r\nSit <i>down</i>\r\n\r\n2\r\n01:00:00,000 --> 01:00:02,000\r\nand breathe\r\n";
  const files = [new File([subtitles], "a.srt"), photo("a.png")];
  const values = {
    title: "Été à l'île",
    transcript: { $file: 0 },
    body: { $text: { document, plain: "" } },
    clips: [{ said: { $file: 0 } }],
  };
  const { id } = await site.create("talks", values, { files });
  await site.create("talks", { ...values, title: "Ete a l’ile" }, { files });

  const talk = await site.get("talks", { slug: "ete-a-lile" });
  expect(talk).toMatchObject({
    id,
    transcript: {
      $transcript: {
        lines: [
          { at: 1.5, text: "Sit down" },
          { at: 3600, text: "and breathe" },
        ],
        plain: "Sit down and breathe",
        url: expect.any(String),
      },
    },
    body: {
      $text: {
        plain: "Sit down.\n\nBreathe.",
        document: {
          content: [
            {},
            {
              attrs: {
                values: { photo: { $image: { width: 1, height: 2, url: expect.any(String) } } },
              },
            },
            {},
          ],
        },
      },
    },
  });
  expect(await site.get("talks", { slug: "ete-a-lile-2" })).toMatchObject({ title: "Ete a l’ile" });
  const [listed] = (await site.list("talks")).items;
  expect(listed).not.toHaveProperty("transcript");
  // The types of a site say that everything in a list is there.
  expect(listed).toMatchObject({
    clips: [{ said: { $transcript: { plain: "Sit down and breathe" } } }],
  });
});

it("turns pages by their number, and says how many there are on each", async () => {
  const site = await openSite(siteOf({ items: collection("records", { name: text }) }));
  for (const name of ["a", "b", "c", "d", "e"]) await site.create("items", { name });
  const byName = { orderBy: [["name", "asc"]], limit: 2, total: true } as const;
  const page = async (number: number, more: Parameters<typeof site.list>[1] = {}) => {
    const { items, total, nextCursor } = await site.list("items", {
      ...byName,
      page: number,
      ...more,
    });
    return { names: items.map(({ name }) => name), total, isLast: nextCursor === null };
  };
  expect(await page(1)).toEqual({ names: ["a", "b"], total: 5, isLast: false });
  expect(await page(3)).toEqual({ names: ["e"], total: 5, isLast: true });
  expect(await page(9)).toEqual({ names: [], total: 5, isLast: true });
  expect(await page(1, { where: { name: { gt: "c" } } })).toMatchObject({ total: 2 });

  const { nextCursor } = await site.list("items", byName);
  for (const wrong of [{ page: 0 }, { page: 2, cursor: nextCursor }, { limit: 101 }, { limit: 0 }])
    await expect(site.list("items", wrong)).rejects.toMatchObject({ code: "invalid" });
});

it("starts from the top with a cursor that it doesn't know, unless somebody reads all", async () => {
  const site = await openSite(siteOf({ items: collection("records", { name: text }) }));
  for (const name of ["a", "b", "c"]) await site.create("items", { name });
  const byName = { orderBy: [["name", "asc"]], limit: 2 } as const;
  const { nextCursor: ofAnother } = await site.list("items", { limit: 1 });
  for (const cursor of ["garbage", "page 2", "é", ofAnother]) {
    const { items } = await site.list("items", { ...byName, cursor });
    expect(items.map(({ name }) => name)).toEqual(["a", "b"]);
    // Whoever goes through all of them would read the first ones again.
    await expect(site.list("items", { ...byName, cursor, isAll: true })).rejects.toMatchObject({
      code: "invalid",
    });
  }
});

it("brings the records of one batch back in the order in which they were made", async () => {
  const site = await openSite(siteOf({ guests: collection("records", { name: text }) }));
  const names = Array.from({ length: 20 }, (_, index) => `Guest ${index}`);
  await site.write(names.map((name) => creating("guests", { name })));
  const read = async (direction: "asc" | "desc") => {
    const { items } = await site.list("guests", { orderBy: [["createdAt", direction]] });
    return items.map(({ name }) => name);
  };
  expect(await read("asc")).toEqual(names);
  expect(await read("desc")).toEqual(names.toReversed());
});

it("gives and sorts a price in the currency that a page asks for, and refuses a third one", async () => {
  const currencies = ["INR", "GBP"];
  const site = await openSite(
    siteOf(
      {
        courses: collection("records", {
          name: text,
          price: { kind: "price", currencies },
          paid: { kind: "amount", currencies, optional: true },
        }),
      },
      { payments: { currencies: { INR: "razorpay", GBP: "stripe" } } },
    ),
  );
  const price = { INR: { $money: [499900, "INR"] }, GBP: { $money: [4900, "GBP"] } };
  const paid = { $money: [4900, "GBP"] };
  const created = await site.create("courses", { name: "Raga", price, paid });

  expect(created).toMatchObject({ price: price.INR, paid });
  expect(await site.get("courses", created.id, { currency: "GBP" })).toMatchObject({
    price: price.GBP,
    paid,
  });
  // Dearer in rupees and cheaper in pounds than the first one.
  const dear = { INR: { $money: [999900, "INR"] }, GBP: { $money: [900, "GBP"] } };
  await site.create("courses", { name: "Tala", price: dear });
  const cheapestIn = async (currency: string) => {
    const { items } = await site.list("courses", { currency, orderBy: [["price", "asc"]] });
    return items.map((course) => course.price);
  };
  expect(await cheapestIn("GBP")).toEqual([dear.GBP, price.GBP]);
  expect(await cheapestIn("INR")).toEqual([price.INR, dear.INR]);
  await expect(cheapestIn("USD")).rejects.toMatchObject({ code: "invalid", fields: ["price"] });
  const cheapest = { orderBy: [["price", "asc"]], limit: 1 } as const;
  const { nextCursor: cursor } = await site.list("courses", { ...cheapest, currency: "GBP" });
  const inRupees = await site.list("courses", { ...cheapest, currency: "INR", cursor });
  expect(inRupees.items).toMatchObject([{ price: price.INR }]);

  const refused = { code: "invalid", fields: ["price"] };
  await expect(
    site.create("courses", { name: "Laya", price: { INR: price.INR } }),
  ).rejects.toMatchObject(refused);
  await expect(
    site.create("courses", { name: "Laya", price: { ...price, USD: { $money: [1, "USD"] } } }),
  ).rejects.toMatchObject(refused);
  await expect(
    site.create("courses", { name: "Laya", price, paid: { $money: [1, "USD"] } }),
  ).rejects.toMatchObject({ code: "invalid", fields: ["paid"] });
});

it("shows and sorts prices in the currency of whoever is signed in, where they have one", async () => {
  const pricedIn = (...currencies: string[]) =>
    collection("records", { price: { kind: "price", currencies } }, { owned: true });
  const site = await openSite(
    siteOf(
      { lessons: pricedIn("GBP", "INR"), shirts: pricedIn("EUR", "GBP") },
      {
        accounts: {
          join: "app",
          signInWith: [],
          fields: { paysIn: { kind: "select", options: ["GBP", "INR"], optional: true } },
        },
        payments: {
          currencies: { GBP: "stripe", EUR: "stripe", INR: "razorpay" },
          currencyFrom: "paysIn",
        },
      },
    ),
  );
  const id = await site.account("ravi");
  await site.people("accounts.update", { id, changes: { paysIn: "INR" } });
  const ravi = signedInAs(id);
  const money = (amount: number, currency: string) => ({ $money: [amount, currency] });
  const create = (name: string, price: Row) => site.create(name, { price }, ravi);
  // The first is cheaper in pounds, and dearer in rupees.
  await create("lessons", { GBP: money(100, "GBP"), INR: money(900, "INR") });
  await create("lessons", { GBP: money(200, "GBP"), INR: money(800, "INR") });
  await create("shirts", { EUR: money(12, "EUR"), GBP: money(10, "GBP") });
  const pricesOf = async (name: string, asker?: Asker) => {
    const asked = { currency: "GBP", orderBy: [["price", "asc"]] } as const;
    const { items } = await site.list(name, asked, asker);
    return items.map(({ price }) => price);
  };

  expect(await pricesOf("lessons", ravi)).toEqual([money(800, "INR"), money(900, "INR")]);
  expect(await pricesOf("shirts", ravi)).toEqual([money(10, "GBP")]);
  // The business may look at the records of somebody whose currency is another one.
  expect(await pricesOf("lessons")).toEqual([money(100, "GBP"), money(200, "GBP")]);
});

it("reads a price as its field is now, after the site dropped a currency or took a new one", async () => {
  const siteWith = (currencies: string[]) =>
    siteOf(
      { courses: collection("records", { name: text, price: { kind: "price", currencies } }) },
      { payments: { currencies: { INR: "razorpay", GBP: "stripe" } } },
    );
  const site = await openSite(siteWith(["GBP", "INR"]));
  const rupees = { $money: [499_900, "INR"] };
  const raga = await site.create("courses", {
    name: "Raga",
    price: { GBP: { $money: [4900, "GBP"] }, INR: rupees },
  });
  const priceIn = async (currency: string) =>
    (await site.get("courses", raga.id, { currency }))?.price;

  // The pounds are still stored, and nobody may be charged them any more.
  await site.release(siteWith(["INR"]));
  expect(await priceIn("GBP")).toEqual(rupees);

  await site.create("courses", { name: "Laya", price: { INR: rupees } });
  await site.release(siteWith(["USD", "INR"]));
  expect(await priceIn("USD")).toEqual(rupees);
  const dollars = { $money: [9900, "USD"] };
  await site.create("courses", { name: "Tala", price: { USD: dollars, INR: rupees } });
  // One at a time, because the cursor behind a price that lacks the currency must go on too.
  for (const [direction, names] of [
    ["asc", ["Tala", "Raga", "Laya"]],
    ["desc", ["Tala", "Laya", "Raga"]],
  ] as const) {
    const found = [];
    let cursor: string | null = null;
    do {
      const page = await site.list("courses", {
        currency: "USD",
        orderBy: [["price", direction]],
        limit: 1,
        cursor,
      });
      found.push(...page.items.map(({ name }) => name));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(found).toEqual(names);
  }

  await expect(site.prepareRelease(siteWith(["EUR"]))).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringMatching(/courses\.price.*3 entries/u),
  });
});

it("keeps nothing of a price in a currency that the site dropped, once somebody saves it again", async () => {
  const siteWith = (currencies: string[]) => {
    const fields: Fields = { name: text, price: { kind: "price", currencies } };
    return siteOf(
      { pages: collection("content", fields), courses: collection("records", fields) },
      { payments: { currencies: { GBP: "stripe", INR: "razorpay" } } },
    );
  };
  const pounds = (minor: number) => ({ $money: [minor, "GBP"] });
  const price = { GBP: pounds(4900), INR: { $money: [499_900, "INR"] } };
  const site = await openSite(siteWith(["GBP", "INR"]));
  const page = { collection: "pages", id: "raga" };
  let before: string | null = null;
  const save = async (values: Row) => {
    const { revision } = await site.staff("content.save_draft", {
      ...page,
      language: "en",
      revision: before,
      values,
      seo: null,
    });
    ({ revision: before } = await site.staff("content.publish", {
      ...page,
      languages: ["en"],
      revision,
    }));
  };
  await save({ name: "Raga", price });
  const course = await site.create("courses", { name: "Raga", price });
  const tala = await site.create("courses", { name: "Tala", price });

  await site.release(siteWith(["GBP"]));
  await save({ price: { GBP: pounds(9900) } });
  await site.update("courses", course.id, { price: { GBP: pounds(9900) } });
  await site.update("courses", tala.id, { name: "Tala at dawn" });
  await site.release(siteWith(["GBP", "INR"]));

  const inRupees = { currency: "INR" };
  expect((await site.get("pages", "raga", inRupees))?.price).toEqual(pounds(9900));
  expect((await site.get("courses", course.id, inRupees))?.price).toEqual(pounds(9900));
  expect((await site.get("courses", tala.id, inRupees))?.price).toEqual(pounds(4900));
});

it("filters by a start, by one of several lines, and through a reference", async () => {
  const reference = (to: string, many = false) =>
    ({ kind: "reference", to, ...(many && { many }), optional: true }) as const;
  const site = await openSite(
    siteOf(
      {
        teachers: collection("content", { name: { kind: "text", translated: true }, city: text }),
        rooms: collection("records", { name: text }),
        classes: collection("records", {
          title: text,
          level: { kind: "select", options: ["Beginner", "Advanced"] },
          teacherId: reference("teachers"),
          roomIds: reference("rooms", true),
        }),
      },
      { languages: ["en", "fr"] },
    ),
  );
  const teach = async (id: string, name: string, languages: readonly string[]) => {
    const entry = { collection: "teachers", id };
    const values = { name, city: "Leeds" };
    const write = (language: string, revision: string | null) =>
      site.staff("content.save_draft", { ...entry, language, values, seo: null, revision });
    const { revision } = await write("en", null);
    const { revision: last } = await write("fr", revision);
    if (languages.length)
      await site.staff("content.publish", { ...entry, languages, revision: last });
  };
  await teach("asha", "Asha", ["en", "fr"]);
  await teach("omar", "Omar", ["fr"]);
  await teach("zoe", "Zoe", []);
  const [attic, cellar] = [
    await site.create("rooms", { name: "Attic" }),
    await site.create("rooms", { name: "Cellar" }),
  ];
  const add = (title: string, level: string, teacherId: string | null, roomIds: string[] = []) =>
    site.create("classes", { title, level, teacherId, roomIds });
  await add("Raga", "Beginner", "asha", [attic.id, cellar.id]);
  await add("Rhythm", "Advanced", "omar", [cellar.id]);
  await add("Breath", "Beginner", null);
  await add("100% voice", "Advanced", "asha");

  const find = async (where: Row, language = "en") => {
    const { items } = await site.list("classes", { where, language, orderBy: [["title", "asc"]] });
    return items.map(({ title }) => title);
  };
  const cases: readonly (readonly [Row, readonly string[]])[] = [
    [{ title: { startsWith: "r" } }, ["Raga", "Rhythm"]],
    [{ title: { startsWith: "1%" } }, []],
    [{ title: { startsWith: "100%" } }, ["100% voice"]],
    [
      { or: [{ title: "Breath" }, { level: "Advanced", teacherId: "asha" }] },
      ["100% voice", "Breath"],
    ],
    [{ level: "Beginner", or: [{ title: "Breath" }, { title: "Rhythm" }] }, ["Breath"]],
    [{ or: [] }, []],
    [{ teacher: { city: "Leeds" } }, ["100% voice", "Raga"]],
    [
      { or: [{ teacher: { name: { startsWith: "as" } } }, { teacherId: null }], level: "Beginner" },
      ["Breath", "Raga"],
    ],
    [{ rooms: { name: "Cellar" } }, ["Raga", "Rhythm"]],
    [{ rooms: { name: "Attic" } }, ["Raga"]],
    [{ rooms: { name: "Hall" } }, []],
  ];
  for (const [where, titles] of cases) expect(await find(where)).toEqual(titles);
  expect(await find({ teacher: { city: "Leeds" } }, "fr")).toEqual([
    "100% voice",
    "Raga",
    "Rhythm",
  ]);

  for (const [where, field] of [
    [{ teacher: "asha" }, "teacherId"],
    [{ teacher: { town: "Leeds" } }, "town"],
    [{ or: { title: "Raga" } }, "or"],
    [{ title: {} }, "title"],
    [{ or: [{ title: "Raga" }, {}] }, "or"],
    [{ teacher: {} }, "teacherId"],
  ] as const)
    await expect(find(where)).rejects.toMatchObject({ code: "invalid", fields: [field] });
});

async function newsSite() {
  const site = await openSite(
    siteOf(
      {
        sections: collection("content", { name: { kind: "text", translated: true } }),
        stories: collection(
          "content",
          {
            title: { kind: "text", translated: true },
            slug: { kind: "slug", from: "title", translated: true },
            sectionId: { kind: "reference", to: "sections" },
          },
          { path: "/$language/news/$slug" },
        ),
        front: collection(
          "single",
          { welcome: { kind: "text", translated: true } },
          { path: "/$language" },
        ),
      },
      { languages: ["fr", "en", "hi"] },
    ),
  );
  const add = async (name: string, id: string, texts: Record<string, Record<string, Json>>) => {
    const entry = { collection: name, id };
    let revision: string | null = null;
    for (const [language, values] of Object.entries(texts))
      ({ revision } = await site.staff("content.save_draft", {
        ...entry,
        language,
        values,
        revision,
        seo: null,
      }));
    await site.staff("content.publish", {
      ...entry,
      languages: Object.keys(texts),
      revision: revision ?? "",
    });
  };
  return { site, add };
}

async function publishedStories() {
  const { site, add } = await newsSite();
  await add("sections", "port", { fr: { name: "Port" } });
  const story = (title: string) => ({ title, sectionId: "port" });
  await add("stories", "quay", { fr: story("Quai"), en: story("Quay"), hi: story("Ghat") });
  await add("stories", "boat", { fr: story("Bateau"), hi: story("Naav") });
  await add("stories", "wave", { hi: story("Lahar") });
  return { site, add, story };
}

const inEnglish = { language: "en", fallback: true, orderBy: [["title", "asc"] as const] };

it("pages through each story once in English or its first published language", async () => {
  const { site } = await publishedStories();
  const all = await site.list("stories", { ...inEnglish, include: ["section"], total: true });
  expect(all).toMatchObject({
    total: 3,
    items: [
      { title: "Bateau", language: "fr", languages: ["fr", "hi"], section: { name: "Port" } },
      { title: "Lahar", language: "hi", languages: ["hi"] },
      { title: "Quay", language: "en", languages: ["fr", "en", "hi"], section: { language: "fr" } },
    ],
  });
  expect(await site.count("stories", { language: "en" })).toBe(1);
  expect(await site.count("stories", { language: "en", fallback: true })).toBe(3);
  const first = await site.list("stories", { ...inEnglish, limit: 2 });
  expect(first.items).toMatchObject([{ id: "boat" }, { id: "wave" }]);
  const second = await site.list("stories", { ...inEnglish, limit: 2, cursor: first.nextCursor });
  expect(second.items).toMatchObject([{ id: "quay", title: "Quay" }]);
  expect(second.nextCursor).toBeNull();
});

it("filters and counts stories by a French section only when fallback is enabled in English", async () => {
  const { site, add } = await publishedStories();
  await add("sections", "park", { en: { name: "Park" } });
  await add("stories", "tree", { en: { title: "Oak", sectionId: "park" } });
  const inPort = { ...inEnglish, where: { section: { name: "Port" } } };
  expect((await site.list("stories", inPort)).items.map(({ id }) => id)).toEqual([
    "boat",
    "wave",
    "quay",
  ]);
  expect(await site.count("stories", { language: "en", fallback: true, where: inPort.where })).toBe(
    3,
  );
  expect(
    await site.count("stories", { language: "en", fallback: false, where: inPort.where }),
  ).toBe(0);
  expect((await site.list("stories", { ...inPort, fallback: false })).items).toEqual([]);
});

it("keeps English links distinct when a fallback story shares a slug", async () => {
  const { site, add, story } = await publishedStories();
  await add("stories", "first-budget", { en: { ...story("Vote"), slug: "budget" } });
  await add("stories", "other-budget", { fr: { ...story("Budget"), slug: "budget" } });
  const { items } = await site.list("stories", inEnglish);
  const urls = new Map(items.map(({ id, url }) => [id, url]));
  expect(urls.get("first-budget")).toEqual({ $path: "/en/news/budget" });
  expect(urls.get("other-budget")).toEqual({ $path: "/en/news/other-budget" });
  const find = async (slug: string, fallback: boolean) =>
    site.get("stories", { slug }, { language: "en", fallback });
  expect(await find("budget", true)).toMatchObject({ id: "first-budget", title: "Vote" });
  expect(await find("other-budget", true)).toMatchObject({
    id: "other-budget",
    title: "Budget",
    seo: { url: { $path: "/fr/news/budget" } },
  });
  expect(await find("bateau", true)).toMatchObject({ id: "boat", language: "fr" });
  expect(await find("ghat", true)).toMatchObject({ id: "quay", title: "Quay", language: "en" });
  expect(await find("bateau", false)).toBeNull();
});

it("keeps the English home page canonical when its welcome comes from Hindi", async () => {
  const { site, add } = await newsSite();
  await add("front", "front", { hi: { welcome: "Namaste" } });
  expect(await site.get("front", "front", { language: "en", fallback: true })).toMatchObject({
    welcome: "Namaste",
    language: "hi",
    url: { $path: "/en" },
    seo: { url: { $path: "/en" } },
  });
  expect(await site.get("front", "front", { language: "en" })).toMatchObject({
    welcome: null,
    language: "en",
  });
});
