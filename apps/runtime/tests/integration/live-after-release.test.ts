import type { Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { askAsSite, openAsOwner, openSite, siteOf, type Studio } from "../support/studio.ts";

/*
 * A title and the posters are the same in every language when an event goes online. The site then
 * gives each language its own, an editor writes both, and only one language is published. Visitors
 * still see the first ones in the other, and so does everything that staff do with what is online.
 */
const optional = true;
const fieldsWith = (more: { readonly translated?: true }): Fields => ({
  title: { kind: "text", ...more },
  posters: { kind: "list", optional, ...more, fields: { image: { kind: "image" } } },
  place: { kind: "text" },
  day: { kind: "date" },
  note: { kind: "text", translated: true, optional },
});
const siteWith = (more: { readonly translated?: true }) =>
  siteOf({
    languages: ["en", "fr"],
    collections: { events: { made: "content", fields: fieldsWith(more) } },
  });

const pixel =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const event = { collection: "events", id: "open-day" };

const revisionOf = async (studio: Studio) =>
  (await studio.call("content.open", event)).state?.revision ?? "";
const draftOf = async (studio: Studio) =>
  (await studio.call("content.open", event)).languages.map(({ values }) => values);

async function seenIn(language: string, id = event.id) {
  const { collection } = event;
  const asked = { collection, by: { id }, language, withPrivate: false, include: [] };
  const response = await askAsSite("data.get", asked, null);
  const { ok }: { ok: Record<string, Json> | null } = await response.json();
  return ok;
}

const written = {
  en: { title: "Summer fair", place: "Garden" },
  fr: { title: "Fête d'été", place: "Garden" },
};
const languages = ["en", "fr"] as const;
type Language = (typeof languages)[number];
const atOf = (language: Language) => languages.indexOf(language);

async function publishOnly(language: Language) {
  await openSite(siteWith({}));
  const olga = await openAsOwner("Olga");
  const upload = async (name: string) => {
    const file = new File([Uint8Array.fromBase64(pixel)], name, { type: "image/png" });
    const { id } = await olga.upload(file, { accepts: { image: true, types: null, maxMb: null } });
    return id;
  };
  const save = async (language: string, values: Record<string, Json>, isNew = false) =>
    olga.call("content.save_draft", {
      ...event,
      language,
      values,
      seo: null,
      revision: isNew ? null : await revisionOf(olga),
    });
  const pictures = (id: string) => [{ image: { $image: { id, alt: "A poster" } } }];
  const [first, english, french] = [
    await upload("first.png"),
    await upload("english.png"),
    await upload("french.png"),
  ];
  await save(
    "en",
    { title: "Open day", posters: pictures(first), place: "Hall", day: "2027-05-01", note: "Free" },
    true,
  );
  await save("en", { note: null });
  await olga.call("content.publish", {
    ...event,
    languages: ["en", "fr"],
    revision: await revisionOf(olga),
  });

  await openSite(siteWith({ translated: true }));
  await save("en", { ...written.en, posters: pictures(english), note: "Bring a coat" });
  await save("fr", { ...written.fr, posters: pictures(french), note: "Prenez un manteau" });
  await olga.call("content.publish", {
    ...event,
    languages: [language],
    revision: await revisionOf(olga),
  });
  return { olga, first };
}

const behind = [
  { published: "fr", stays: "en" },
  { published: "en", stays: "fr" },
] as const;

it.each(behind)(
  "shows and restores what visitors still see in $stays, once only $published is published",
  async ({ published, stays }) => {
    const { olga } = await publishOnly(published);
    const live = { title: "Open day", place: "Garden", note: null };
    expect(await seenIn(stays)).toMatchObject(live);
    expect(await seenIn(published)).toMatchObject(written[published]);

    const online = await olga.call("content.online", {
      ...event,
      revision: await revisionOf(olga),
    });
    expect(online.languages[atOf(stays)]?.values).toMatchObject(live);
    expect(online.languages[atOf(published)]?.values).toMatchObject(written[published]);

    const { state, undo } = await olga.call("content.discard", {
      ...event,
      revision: await revisionOf(olga),
    });
    expect((await draftOf(olga))[atOf(stays)]).toMatchObject(live);
    expect((await draftOf(olga))[atOf(published)]).toMatchObject(written[published]);
    expect(state).toMatchObject({ changed: [], rewritten: [] });
    const undone = await olga.call("content.restore_version", {
      ...event,
      number: undo,
      revision: state.revision,
    });
    expect(undone.rewritten).toEqual([stays]);
    expect((await draftOf(olga))[atOf(stays)]).toMatchObject(written[stays]);
  },
);

it.each(behind)(
  "keeps the picture that visitors still see in $stays, also once $published is offline",
  async ({ published, stays }) => {
    const { olga, first } = await publishOnly(published);
    const remove = async () => olga.call("media.delete", { ids: [first] });
    const used = async () => (await olga.call("media.open", { id: first })).uses;
    expect(await used()).toMatchObject([{ id: event.id, state: "online" }]);
    await expect(remove()).rejects.toMatchObject({ code: "in_use" });

    await olga.call("content.unpublish", {
      ...event,
      languages: [published],
      revision: await revisionOf(olga),
    });
    expect(await used()).toMatchObject([{ id: event.id, state: "online" }]);
    await expect(remove()).rejects.toMatchObject({ code: "in_use" });
    expect(await seenIn(stays)).toMatchObject({ title: "Open day" });
  },
);

it.each(behind)(
  "copies what visitors see in $stays to another day, once only $published is published",
  async ({ published, stays }) => {
    const { olga } = await publishOnly(published);
    const { revision, online } = await olga.call("content.before_repeat", event);
    expect(online).toEqual(["en", "fr"]);
    await olga.call("content.repeat", {
      ...event,
      revision,
      start: "day",
      moving: ["day"],
      copies: [{ id: "next-week", day: "2027-05-08" }],
    });
    expect(await seenIn(stays, "next-week")).toMatchObject({ title: "Open day" });
    expect(await seenIn(published, "next-week")).toMatchObject({
      title: written[published].title,
      day: "2027-05-08",
    });
  },
);
