import type { Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { askAsSite, openAsOwner, openSite, siteOf, type Studio } from "../support/studio.ts";

/*
 * A title and the posters are the same in every language when an event goes online. The site then gives
 * each language its own, an editor writes both, and only French is published. English visitors still
 * see the first ones, and so does everything that staff do with what is online.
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

async function publishOnlyFrench() {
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
  await save("en", { title: "Summer fair", posters: pictures(english), note: "Bring a coat" });
  await save("fr", { title: "Fête d'été", posters: pictures(french), place: "Garden" });
  await olga.call("content.publish", {
    ...event,
    languages: ["fr"],
    revision: await revisionOf(olga),
  });
  return { olga, first };
}

it("shows and restores the English title that visitors still see", async () => {
  const { olga } = await publishOnlyFrench();
  expect(await seenIn("en")).toMatchObject({ title: "Open day", place: "Garden", note: null });
  expect(await seenIn("fr")).toMatchObject({ title: "Fête d'été", place: "Garden" });

  const online = await olga.call("content.online", { ...event, revision: await revisionOf(olga) });
  expect(online.languages.map(({ values }) => values)).toMatchObject([
    { title: "Open day", place: "Garden", note: null },
    { title: "Fête d'été", place: "Garden", note: null },
  ]);

  const { state, undo } = await olga.call("content.discard", {
    ...event,
    revision: await revisionOf(olga),
  });
  expect(await draftOf(olga)).toMatchObject([
    { title: "Open day", place: "Garden", note: null },
    { title: "Fête d'été", place: "Garden", note: null },
  ]);
  expect(state).toMatchObject({ changed: [], rewritten: [] });
  const undone = await olga.call("content.restore_version", {
    ...event,
    number: undo,
    revision: state.revision,
  });
  expect(undone.rewritten).toEqual(["en"]);
  expect(await draftOf(olga)).toMatchObject([
    { title: "Summer fair", place: "Garden", note: "Bring a coat" },
    { title: "Fête d'été", place: "Garden" },
  ]);
});

it("keeps the picture that English visitors still see, also once French is offline", async () => {
  const { olga, first } = await publishOnlyFrench();
  const remove = async () => olga.call("media.delete", { ids: [first] });
  const used = async () => (await olga.call("media.open", { id: first })).uses;
  expect(await used()).toMatchObject([{ id: event.id, state: "online" }]);
  await expect(remove()).rejects.toMatchObject({ code: "in_use" });

  await olga.call("content.unpublish", {
    ...event,
    languages: ["fr"],
    revision: await revisionOf(olga),
  });
  expect(await used()).toMatchObject([{ id: event.id, state: "online" }]);
  await expect(remove()).rejects.toMatchObject({ code: "in_use" });
  expect(await seenIn("en")).toMatchObject({ title: "Open day" });
});

it("copies the English title that visitors see to another day", async () => {
  const { olga } = await publishOnlyFrench();
  const { revision, online } = await olga.call("content.before_repeat", event);
  expect(online).toEqual(["en", "fr"]);
  await olga.call("content.repeat", {
    ...event,
    revision,
    start: "day",
    moving: ["day"],
    copies: [{ id: "next-week", day: "2027-05-08" }],
  });
  expect(await seenIn("en", "next-week")).toMatchObject({ title: "Open day", day: "2027-05-08" });
  expect(await seenIn("fr", "next-week")).toMatchObject({ title: "Fête d'été" });
});
