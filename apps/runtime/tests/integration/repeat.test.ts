import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import {
  listing,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
  type Studio,
} from "../support/studio.ts";

const translated = true;
/** A yoga school whose room has one class at a time. */
const school = siteOf({
  languages: ["en", "fr"],
  collections: {
    classes: {
      made: "content",
      path: "/$language/classes/$slug",
      fields: {
        title: { kind: "text", translated },
        slug: { kind: "slug", from: "title", translated },
        starts: { kind: "datetime" },
        ends: { kind: "datetime" },
        bookBy: { kind: "date", optional: true },
      },
      capacity: [{ max: 1, during: ["starts", "ends"] }],
    },
  },
});

const at = (time: string) => ({ $date: `${time}:00.000Z` });
const nameOf = (id: string) => ({ collection: "classes", id });

async function save(
  studio: Studio,
  id: string,
  texts: { readonly [language: string]: { readonly [field: string]: Json } },
  before: string | null = null,
) {
  let revision = before;
  for (const [language, values] of Object.entries(texts))
    ({ revision } = await studio.call("content.save_draft", {
      ...nameOf(id),
      language,
      values,
      seo: null,
      revision,
    }));
  return revision ?? "";
}
const publish = (studio: Studio, id: string, languages: readonly string[], revision: string) =>
  studio.call("content.publish", { ...nameOf(id), languages, revision });

/** The Monday class at six in the evening, a week before the clocks in London change. */
const monday = {
  en: { title: "Yoga", starts: at("2027-03-22T18:00"), ends: at("2027-03-22T19:00") },
};
const weekly = { start: "starts", moving: ["starts", "ends", "bookBy"] };

const listed = async (studio: Studio) => {
  const { items } = await studio.call("content.list", {
    collection: "classes",
    language: "en",
    show: "all",
    ...listing,
    limit: 60,
  });
  return items.map(({ id }) => id).toSorted();
};

it("adds every week or none, and says which day isn't free", async () => {
  await openSite(school);
  const olga = await openAsOwner("Olga");
  await publish(olga, "yoga", ["en"], await save(olga, "yoga", monday));
  const choir = {
    en: { title: "Choir", starts: at("2027-04-05T17:30"), ends: at("2027-04-05T18:30") },
  };
  await publish(olga, "choir", ["en"], await save(olga, "choir", choir));

  const { revision } = await olga.call("content.before_repeat", nameOf("yoga"));
  const copies = [
    { id: "march-29", day: "2027-03-29" },
    { id: "april-5", day: "2027-04-05" },
    { id: "april-12", day: "2027-04-12" },
  ];
  const all = { ...nameOf("yoga"), revision, ...weekly, copies };
  await expect(olga.call("content.repeat", all)).rejects.toMatchObject({
    code: "full",
    message: expect.stringMatching(/April 5, 2027 isn't free.+"Choir"/u),
  });
  expect(await listed(olga)).toEqual(["choir", "yoga"]);

  const free = { ...all, copies: copies.filter(({ id }) => id !== "april-5") };
  await olga.call("content.repeat", free);
  // The answer got lost, so the browser asks again.
  await olga.call("content.repeat", free);
  expect(await listed(olga)).toEqual(["april-12", "choir", "march-29", "yoga"]);
  const copy = await olga.call("content.open", nameOf("march-29"));
  expect(copy.state?.published).toEqual([
    { language: "en", page: "https://site.example/en/classes/yoga-2" },
  ]);
  // Six o'clock in summer time.
  expect(copy.languages[0]?.values).toMatchObject({ starts: at("2027-03-29T17:00") });
});

it("copies what visitors see, and only drafts for somebody who may not publish", async () => {
  await openSite(school);
  const olga = await openAsOwner("Olga");
  const texts = {
    en: { ...monday.en, bookBy: "2027-03-20" },
    fr: { title: "Yoga du lundi" },
  };
  const online = await publish(olga, "yoga", ["en", "fr"], await save(olga, "yoga", texts));
  await save(olga, "yoga", { en: { title: "Yoga with a new teacher" } }, online.revision);

  const before = await olga.call("content.before_repeat", nameOf("yoga"));
  expect(before).toMatchObject({ online: ["en", "fr"], leavesOut: true });
  const repeat = (studio: Studio, id: string) =>
    studio.call("content.repeat", {
      ...nameOf("yoga"),
      revision: before.revision,
      ...weekly,
      copies: [{ id, day: "2027-03-29" }],
    });
  await repeat(olga, "hers");
  const hers = await olga.call("content.open", nameOf("hers"));
  expect(hers.state?.published.map(({ language }) => language)).toEqual(["en", "fr"]);
  expect(hers.languages.map(({ values }) => values)).toMatchObject([
    { title: "Yoga", bookBy: "2027-03-27" },
    { title: "Yoga du lundi", bookBy: "2027-03-27" },
  ]);

  const wes = await openAsColleague(olga, "Wes", "writer");
  expect(await wes.call("content.before_repeat", nameOf("yoga"))).toMatchObject({
    online: [],
    leavesOut: false,
  });
  await repeat(wes, "his");
  const his = await wes.call("content.open", nameOf("his"));
  expect(his.state?.published).toEqual([]);
  expect(his.languages[0]?.values).toMatchObject({ title: "Yoga with a new teacher" });
});

it("publishes the full batch of weekly classes in four languages", async () => {
  const languages = ["en", "fr", "hi", "ar"] as const;
  await openSite({ ...school, languages: [...languages] });
  const olga = await openAsOwner("Olga");
  const texts = Object.fromEntries(languages.map((one) => [one, { title: `Yoga ${one}` }]));
  const revision = await save(olga, "yoga", { ...texts, en: monday.en });
  await publish(olga, "yoga", languages, revision);
  const before = await olga.call("content.before_repeat", nameOf("yoga"));
  // One school year of weekly classes fits in a single batch.
  expect(before.most).toBeGreaterThanOrEqual(30);
  const copies = Array.from({ length: before.most }, (_, week) => ({
    id: `week-${week}`,
    day: new Date(Date.UTC(2027, 2, 29 + week * 7)).toISOString().slice(0, 10),
  }));
  await olga.call("content.repeat", {
    ...nameOf("yoga"),
    revision: before.revision,
    ...weekly,
    copies,
  });
  expect(await listed(olga)).toEqual(["yoga", ...copies.map(({ id }) => id)].sort());
  const last = await olga.call("content.open", nameOf(`week-${before.most - 1}`));
  expect(last.state?.published.map(({ language }) => language).sort()).toEqual([
    "ar",
    "en",
    "fr",
    "hi",
  ]);
});
