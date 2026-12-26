import { content, defineSite, field, markdown, money, records, refused } from "pakshi";
import { expect, it } from "vitest";

import { openSite } from "./support/site-worker.ts";

const makeSite = () =>
  defineSite({
    name: "Saanjh",
    timeZone: "Asia/Kolkata",
    languages: ["en-IN"],
    email: { from: "hello@saanjh.example" },
    accounts: { join: "anyone" },
    payments: { currencies: { INR: "razorpay" } },
    data: {
      courses: content({
        path: "/courses/$slug",
        fields: {
          title: field.text(),
          slug: field.slug({ from: "title" }),
          price: field.money({ currency: "INR" }),
          starts: field.datetime(),
          cover: field.image(),
          story: field.richText({
            blocks: { clip: { still: field.image(), at: field.datetime() } },
          }),
        },
      }),

      visits: records({
        owned: true,
        whenAccountDeleted: "delete",
        fields: {
          photo: field.image(),
          paid: field.money({ currency: "INR" }),
          starts: field.datetime(),
          people: field.number({ min: 1 }),
          link: field.privateLink({ path: "/visit/$token" }),
          report: field.richText({ default: markdown("*Nothing* yet.") }),
        },
      }),
    },
  });

const picture = {
  id: "f1",
  url: "/pakshi/files/f1/a.jpg",
  alt: "A raag",
  width: 800,
  height: 600,
  focus: { x: 0.5, y: 0.5 },
};
const course = {
  id: "c1",
  title: "Raag Yaman",
  price: { $money: [499_900, "INR"] },
  starts: { $date: "2027-02-14T09:00:00.000Z" },
  cover: { $image: picture },
  story: {
    $text: {
      plain: "Listen first.",
      document: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Listen first." }] },
          {
            type: "block",
            attrs: {
              id: "b1",
              block: "clip",
              values: { still: { $image: picture }, at: { $date: "2027-02-14T09:00:00.000Z" } },
            },
          },
        ],
      },
    },
  },
} as const;

it("reads dates, money, pictures and texts as the site's own values", async () => {
  const site = makeSite();
  const { visit } = openSite(site, { answer: () => course });
  const { result } = await visit(() => site.data.courses.get("c1"));

  expect(result).toMatchObject({
    title: "Raag Yaman",
    price: { minorUnits: 499_900, currency: "INR", text: "₹4,999" },
    starts: new Date("2027-02-14T09:00:00Z"),
    cover: { url: `https://saanjh.example${picture.url}`, width: 800 },
    story: { plain: "Listen first." },
  });
});

const write = <Value>(value: Value) => [value].join("");

it("refuses to write an amount, a picture or a formatted text into a text", async () => {
  const site = makeSite();
  const { visit } = openSite(site, { answer: () => course });
  const { result } = await visit(() => site.data.courses.get("c1"));

  expect(() => write(result?.price)).toThrow(/price\.text/u);
  expect(() => write(result?.cover)).toThrow(/\.url/u);
  expect(() => write(result?.story)).toThrow(/\.plain/u);
});

it("sends uploads beside the message, and values in the form that the Runtime reads", async () => {
  const site = makeSite();
  const { visit, calls } = openSite(site, { answer: () => [{ id: "v1" }] });
  const photo = new File(["pixels"], "boat.jpg", { type: "image/jpeg" });
  await visit(() =>
    site.data.visits.mine.create({
      photo,
      paid: money("250.50", "INR"),
      starts: new Date("2027-06-01T03:30:00Z"),
      people: 2,
    }),
  );

  const [call] = calls;
  expect(call?.input).toMatchObject({
    changes: [
      {
        change: "create",
        collection: "visits",
        mine: true,
        values: {
          photo: { $file: 0 },
          paid: { $money: [25_050, "INR"] },
          starts: { $date: "2027-06-01T03:30:00.000Z" },
          people: 2,
        },
      },
    ],
  });
  expect(call?.files.map(({ name }) => name)).toEqual(["boat.jpg"]);
});

it("writes Markdown as Studio saves a formatted text", async () => {
  const site = makeSite();
  const { visit, calls } = openSite(site, { answer: () => [{ id: "v1" }] });
  const report = markdown("Sang **well**.\n\nMore next week.");
  await visit(() => site.data.visits.update("v1", { report }));

  const content = [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Sang ", marks: [] },
        { type: "text", text: "well", marks: [{ type: "bold" }] },
        { type: "text", text: ".", marks: [] },
      ],
    },
    { type: "paragraph", content: [{ type: "text", text: "More next week.", marks: [] }] },
  ];
  expect(calls.at(-1)?.input).toMatchObject({
    changes: [
      {
        values: {
          report: {
            $text: { document: { type: "doc", content }, plain: "Sang well.\nMore next week." },
          },
        },
      },
    ],
  });
});

it("saves a picture and a text again as they were read, also after a trip to the browser", async () => {
  const site = makeSite();
  const visits = { photo: { $image: picture }, starts: course.starts };
  const { visit, calls } = openSite(site, { answer: () => [visits] });
  await visit(async () => {
    const saved = await site.data.visits.create({
      accountId: "a1",
      photo: { ...picture },
      paid: money(1, "INR"),
      starts: new Date(course.starts.$date),
      people: 1,
    });
    await site.data.visits.update("v1", { photo: structuredClone(saved.photo) });
  });

  expect(calls.at(-1)?.input).toMatchObject({
    changes: [
      {
        change: "update",
        id: "v1",
        values: { photo: { $image: { id: picture.id, alt: picture.alt } } },
      },
    ],
  });
});

it("sends a batch as one call, in which a later change can name an earlier record", async () => {
  const site = makeSite();
  const { visit, calls } = openSite(site);
  const { result: id } = await visit(() =>
    site.batch((data) => {
      data.visits.update("v1", { people: { add: 1 } }, { if: { version: "7" } });
      return data.visits.create({
        accountId: "a1",
        photo: new File([""], "x.jpg"),
        paid: money(0, "INR"),
        starts: new Date(0),
        people: 1,
      });
    }),
  );

  expect(calls).toHaveLength(1);
  expect(calls[0]?.input).toMatchObject({
    changes: [
      { change: "update", id: "v1", values: { people: { add: 1 } }, if: { version: "7" } },
      { change: "create", id, values: { accountId: "a1" } },
    ],
  });
});

it("gives a record the ID that something else knows it by", async () => {
  const site = makeSite();
  const { visit, calls } = openSite(site, { answer: () => [{ id: "v1" }] });
  const values = {
    photo: new File([""], "x.jpg"),
    paid: money(0, "INR"),
    starts: new Date(0),
    people: 1,
  };
  await visit(() => site.data.visits.mine.create(values, { id: "from-before" }));
  expect(calls[0]?.input).toMatchObject({ changes: [{ change: "create", id: "from-before" }] });
});

it("stops a filter that would match everything by mistake", async () => {
  const site = makeSite();
  const { visit, calls } = openSite(site);
  const accountId = new Array<string>()[0];

  await expect(
    // @ts-expect-error The compiler finds it here, but not in a filter that is put together in parts.
    visit(() => site.data.visits.list({ where: { people: { gte: 2 }, accountId } })),
  ).rejects.toThrow("The filter visits.accountId is undefined. Leave it out to match all.");
  expect(calls).toEqual([]);
});

it("brings every match of a long list, page by page", async () => {
  const site = makeSite();
  const pages = [
    { items: [{ id: "c1" }, { id: "c2" }], nextCursor: "after-c2" },
    { items: [{ id: "c3" }], nextCursor: null },
  ];
  const { visit } = openSite(site, { answer: () => pages.shift() ?? null });
  const { result } = await visit(() => Array.fromAsync(site.data.courses.all()));

  expect(result.map(({ id }) => id)).toEqual(["c1", "c2", "c3"]);
});

it("lets the site's code tell a refusal from a fault", async () => {
  const site = makeSite();
  const refusal = {
    refused: {
      _tag: "Refusal",
      code: "full",
      message: "This class is full.",
      collection: "visits",
    },
  } as const;
  const { visit } = openSite(site, { answer: () => refusal });
  const { result: error } = await visit(() =>
    site.data.visits.delete("v1").catch((cause: Error) => cause),
  );

  if (!refused(error, "duplicate", "full")) throw new Error("It isn't recognised.");
  expect(error).toMatchObject({
    message: "This class is full.",
    code: "full",
    collection: "visits",
  });
  expect(refused(error, "duplicate")).toBe(false);
  expect(refused(new Error("full"), "full")).toBe(false);
});
