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
  slug: { kind: "slug", from: "title", ...more },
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

/** A poster that goes online by itself before the release: a first one, or one in place of another. */
type Later = "added" | "replaced";

async function publishOnly(language: Language, later?: Later) {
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
  const [first, second, english, french] = [
    await upload("first.png"),
    await upload("second.png"),
    await upload("english.png"),
    await upload("french.png"),
  ];
  const publish = async (...chosen: readonly Language[]) =>
    olga.call("content.publish", {
      ...event,
      languages: chosen,
      revision: await revisionOf(olga),
    });
  // Nobody has touched the field before the one that is added.
  const start = later === "added" ? {} : { posters: pictures(first) };
  await save(
    "en",
    { title: "Open day", ...start, place: "Hall", day: "2027-05-01", note: "Free" },
    true,
  );
  await save("en", { note: null });
  await publish("en", "fr");
  if (later) {
    // It shows in both, and only the version of this language has it.
    await save("en", { posters: pictures(second) });
    await publish(language);
  }

  await openSite(siteWith({ translated: true }));
  await save("en", { ...written.en, posters: pictures(english), note: "Bring a coat" });
  await save("fr", { ...written.fr, posters: pictures(french), note: "Prenez un manteau" });
  await publish(language);
  return { olga, poster: later ? second : first };
}

interface Behind {
  readonly published: Language;
  readonly stays: Language;
  readonly later?: Later;
}
const behind: readonly Behind[] = [
  { published: "fr", stays: "en" },
  { published: "en", stays: "fr" },
  { published: "en", stays: "fr", later: "added" },
  { published: "fr", stays: "en", later: "replaced" },
];

it.each(behind)(
  "shows and restores what visitors still see in $stays, once only $published is published (poster $later)",
  async ({ published, stays, later }) => {
    const { olga, poster } = await publishOnly(published, later);
    const image = { $image: expect.objectContaining({ id: poster }) };
    const posters = [expect.objectContaining({ image })];
    const live = { title: "Open day", posters, place: "Garden", note: null };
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
    // The draft follows the title for its address, as it did when it went online.
    expect((await draftOf(olga))[atOf(stays)]).toMatchObject({ ...live, slug: null });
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
  "keeps the picture that visitors still see in $stays, also once $published is offline (poster $later)",
  async ({ published, stays, later }) => {
    const { olga, poster } = await publishOnly(published, later);
    const remove = async () => olga.call("media.delete", { ids: [poster] });
    const used = async () => (await olga.call("media.open", { id: poster })).uses;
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
  "copies what visitors see in $stays to another day, once only $published is published (poster $later)",
  async ({ published, stays, later }) => {
    const { olga, poster } = await publishOnly(published, later);
    const { revision, online } = await olga.call("content.before_repeat", event);
    expect(online).toEqual(["en", "fr"]);
    await olga.call("content.repeat", {
      ...event,
      revision,
      start: "day",
      moving: ["day"],
      copies: [{ id: "next-week", day: "2027-05-08" }],
    });
    expect(await seenIn(stays, "next-week")).toMatchObject({
      title: "Open day",
      day: "2027-05-08",
      posters: [{ image: { $image: { id: poster } } }],
    });
    expect(await seenIn(published, "next-week")).toMatchObject({
      title: written[published].title,
      day: "2027-05-08",
    });
  },
);

it("keeps the picture that visitors still see in a list inside a section that all languages share", async () => {
  const pageWith = (
    questions: { readonly translated?: true },
    ask: { readonly translated?: true },
  ) =>
    siteOf({
      languages: ["en", "fr"],
      collections: {
        events: {
          made: "content",
          fields: {
            title: { kind: "text" },
            sections: {
              kind: "list",
              fields: {
                questions: {
                  kind: "list",
                  ...questions,
                  fields: { image: { kind: "image" }, ask: { kind: "text", ...ask } },
                },
              },
            },
          },
        },
      },
    });
  await openSite(pageWith({}, { translated: true }));
  const olga = await openAsOwner("Olga");
  const upload = async (name: string) => {
    const file = new File([Uint8Array.fromBase64(pixel)], name, { type: "image/png" });
    return (await olga.upload(file, { accepts: { image: true, types: null, maxMb: null } })).id;
  };
  const [first, second, english] = [
    await upload("first.png"),
    await upload("second.png"),
    await upload("english.png"),
  ];
  const sections = (id: string, ask: string) => [
    { id: "s", questions: [{ id: "q", image: { $image: { id, alt: "A stall" } }, ask }] },
  ];
  const save = async (language: Language, values: Record<string, Json>, isNew = false) =>
    olga.call("content.save_draft", {
      ...event,
      language,
      values,
      seo: null,
      revision: isNew ? null : await revisionOf(olga),
    });
  const publish = async (...chosen: readonly Language[]) =>
    olga.call("content.publish", {
      ...event,
      languages: chosen,
      revision: await revisionOf(olga),
    });
  await save("en", { title: "Fair", sections: sections(first, "Where is it?") }, true);
  await save("fr", { sections: sections(first, "Où est-ce ?") });
  await publish("en", "fr");
  await save("en", { sections: sections(second, "Where is it?") });
  await publish("en");

  await openSite(pageWith({ translated: true }, {}));
  await save("en", { sections: sections(english, "Where is the fair?") });
  await publish("en");
  await save("en", { sections: sections(english, "Where do we meet?") });
  await publish("en");

  const shown = (id: string, ask: string) => [
    { questions: [{ image: { $image: expect.objectContaining({ id }) }, ask }] },
  ];
  expect(await seenIn("fr")).toMatchObject({ sections: shown(second, "Où est-ce ?") });
  const online = await olga.call("content.online", { ...event, revision: await revisionOf(olga) });
  expect.soft(online.languages[1]?.values).toMatchObject({
    sections: shown(second, "Où est-ce ?"),
  });
  await olga.call("content.discard", { ...event, revision: await revisionOf(olga) });
  expect.soft((await draftOf(olga))[1]).toMatchObject({ sections: shown(second, "Où est-ce ?") });
  await expect.soft(olga.call("media.delete", { ids: [second] })).rejects.toMatchObject({
    code: "in_use",
  });
  expect(await seenIn("fr")).toMatchObject({ sections: shown(second, "Où est-ce ?") });
});
