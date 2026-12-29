import { content, defineSite, field } from "pakshi";
import { expect, it } from "vitest";

import { openSite } from "../support/site-worker.ts";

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
  const { result } = await visit(() => site.data.courses.get({ id: "c1" }));

  expect(result).toMatchObject({
    title: "Raag Yaman",
    price: { minorUnits: 499_900, currency: "INR", text: "₹4,999" },
    starts: new Date("2027-02-14T09:00:00Z"),
    cover: { url: `https://saanjh.example${picture.url}`, width: 800 },
    story: {
      plain: "Listen first.",
      document: {
        content: expect.arrayContaining([
          expect.objectContaining({
            attrs: {
              id: "b1",
              block: "clip",
              values: {
                still: { ...picture, url: "https://saanjh.example/pakshi/files/f1/a.jpg" },
                at: new Date("2027-02-14T09:00:00Z"),
              },
            },
          }),
        ]),
      },
    },
  });
});

const write = <Value>(value: Value) => [value].join("");

it("refuses to write an amount, a picture or a formatted text into a text", async () => {
  const site = makeSite();
  const { visit } = openSite(site, { answer: () => course });
  const { result } = await visit(() => site.data.courses.get({ id: "c1" }));

  expect(() => write(result?.price)).toThrow(/price\.text/u);
  expect(() => write(result?.cover)).toThrow(/\.url/u);
  expect(() => write(result?.story)).toThrow(/\.plain/u);
});

it("stops a filter that would match everything by mistake", async () => {
  const site = makeSite();
  const { visit } = openSite(site);
  const slug = new Array<string>()[0];

  await expect(
    visit(() =>
      // @ts-expect-error The compiler finds it here, but not in a filter that is put together in parts.
      site.data.courses.list({ where: { title: "Raag", slug }, limit: 5 }),
    ),
  ).rejects.toThrow(/courses\.slug/u);
});

it("brings all matches of a long list in a loop, and up to 1,000 at once", async () => {
  const site = makeSite();
  /** A Runtime with so many courses, whose cursor is the number of the next one. */
  const visitWith = (many: number) =>
    openSite(site, {
      answer: ({ input }) => {
        // SAFETY: It is only asked for lists here.
        const { cursor, limit } = input as { cursor: string | null; limit: number };
        const from = Number(cursor ?? 0);
        const until = Math.min(many, from + limit);
        const items = Array.from({ length: until - from }, (_, index) => ({
          id: `c${from + index}`,
        }));
        return { items, nextCursor: until < many ? String(until) : null, total: null };
      },
    }).visit;
  const all = await visitWith(1000)(async () => await site.data.courses.all());
  expect(all.result).toHaveLength(1000);
  expect(all.result.at(-1)).toMatchObject({ id: "c999" });

  await expect(visitWith(1001)(async () => await site.data.courses.all())).rejects.toMatchObject({
    code: "invalid",
  });
  // A function that only gives the list on is over before anybody reads it.
  const given = await visitWith(3)(async () => ({ all: site.data.courses.all() }));
  expect(await given.result.all).toHaveLength(3);
  const looped = await visitWith(1001)(() => Array.fromAsync(site.data.courses.all()));
  expect(looped.result).toHaveLength(1001);
  expect(looped.result.at(-1)).toMatchObject({ id: "c1000" });
});
