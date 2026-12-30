import type { Json } from "@repo/definition/wire";
import { assert, expect, it } from "vitest";

import {
  advanceTo,
  askAsSite,
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
  type Studio,
} from "../support/studio.ts";

const translated = true;
const newspaper = siteOf({
  languages: ["en", "fr"],
  roles: { reporter: { label: "Reporter", can: ["articles.edit"] } },
  collections: {
    articles: {
      made: "content",
      path: "/$language/news/$slug",
      fields: {
        title: { kind: "text", translated },
        slug: { kind: "slug", from: "title", translated },
        photo: { kind: "image", optional: true },
        body: { kind: "richText", optional: true },
        letter: { kind: "file", optional: true, types: ["application/pdf"] },
        scan: { kind: "file", optional: true, private: true },
        menu: { kind: "text", format: "url", optional: true },
        talk: { kind: "file", optional: true },
        words: { kind: "transcript", from: "talk", optional: true },
      },
    },
    /** The minutes of the board, which only some may read. */
    board: {
      made: "content",
      fields: { subject: { kind: "text" }, photo: { kind: "image", optional: true } },
    },
    lost: {
      made: "records",
      fields: { what: { kind: "text" }, photo: { kind: "image", optional: true } },
    },
  },
});

const pixel =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const upload = async (studio: Studio, name: string, png = pixel) =>
  studio.upload(new File([Uint8Array.fromBase64(png)], name, { type: "image/png" }), {
    accepts: { image: true, types: null, maxMb: null },
  });

const uploadPdf = async (studio: Studio, name: string) =>
  studio.upload(new File(["%PDF-1.4"], name, { type: "application/pdf" }), {
    accepts: { image: false, types: null, maxMb: null },
  });
const focus = { x: 0.5, y: 0.5 };

const nameOf = (id: string) => ({ collection: "articles", id });
const save = async (
  studio: Studio,
  id: string,
  values: { readonly [name: string]: Json },
  revision: string | null = null,
) =>
  studio.call("content.save_draft", {
    ...nameOf(id),
    language: "en",
    values,
    seo: null,
    revision,
  });
const wanted = {
  search: null,
  kind: "all",
  show: "all",
  orderBy: "newest",
  limit: 50,
  cursor: null,
} as const;

it("deletes a picture only when no page needs it, and an earlier version loses it", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: owl } = await upload(olga, "owl.png");
  const photo = { $image: { id: owl, alt: "An owl at night" } };
  const first = await save(olga, "birds", { title: "Birds", photo });
  const online = await olga.call("content.publish", {
    ...nameOf("birds"),
    languages: ["en"],
    revision: first.revision,
  });
  // The draft lets go of it, and visitors still see it.
  const draft = await save(olga, "birds", { photo: null }, online.revision);
  const remove = () => olga.call("media.delete", { ids: [owl] });
  await expect(remove()).rejects.toMatchObject({
    code: "in_use",
    message: 'This is still needed in "Birds". Take it out there first.',
  });
  expect(await olga.call("media.open", { id: owl })).toMatchObject({
    medium: { name: "owl.png", alt: { en: "An owl at night" }, isUsed: true },
    uses: [{ title: "Birds", state: "online" }],
    isInVersions: true,
  });

  await olga.call("content.publish", {
    ...nameOf("birds"),
    languages: ["en"],
    revision: draft.revision,
  });
  const unused = await olga.call("media.list", { ...wanted, show: "unused" });
  expect(unused.items.map(({ id }) => id)).toEqual([owl]);
  await remove();
  expect((await olga.call("media.list", wanted)).items).toEqual([]);
  const { state } = await olga.call("content.open", nameOf("birds"));
  await olga.call("content.restore_version", {
    ...nameOf("birds"),
    number: 1,
    revision: state?.revision ?? "",
  });
  const { languages } = await olga.call("content.open", nameOf("birds"));
  expect(languages[0]?.values).toMatchObject({ title: "Birds", photo: null });
});

it("keeps a picture for a deleted entry that can still come back", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: owl } = await upload(olga, "owl.png");
  const { revision } = await save(olga, "birds", {
    title: "Birds",
    photo: { $image: { id: owl, alt: "" } },
  });
  await olga.call("content.delete", { ...nameOf("birds"), revision });
  await expect(olga.call("media.delete", { ids: [owl] })).rejects.toMatchObject({ code: "in_use" });
  await advanceTo(Date.now() + 31 * 86_400_000);
  const later = await openAsOwner("Oscar");
  await later.call("media.delete", { ids: [owl] });
  expect((await later.call("media.list", wanted)).items).toEqual([]);
});

it("serves each replacement and the restored picture on both pages with their own alt text", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: owl } = await upload(olga, "owl.png");
  const kite =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQI12P4z8AAAAMBAQAY3Y2wAAAAAElFTkSuQmCC";
  const crow =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQI12NgaGAAAAEEAIGh1dj6AAAAAElFTkSuQmCC";
  const pages = [
    { id: "birds", title: "Birds", alt: "" },
    { id: "park", title: "Park", alt: "A bird in the park" },
  ];
  for (const { id, title, alt } of pages) {
    const photo = { $image: { id: owl, alt } };
    const { revision } = await save(olga, id, { title, photo });
    await olga.call("content.publish", { ...nameOf(id), languages: ["en"], revision });
  }
  const checkPages = async (png: string, description: string) => {
    for (const [id, alt] of [
      ["birds", description],
      ["park", "A bird in the park"],
    ] as const) {
      const read = {
        collection: "articles",
        by: { id },
        language: "en",
        withPrivate: false,
        include: [],
      };
      const answer = await askAsSite("data.get", read, null, { guest: "reader" });
      const { ok } = await answer.json<{
        ok: { photo: { $image: { url: string; alt: string } } };
      }>();
      const image = ok.photo.$image;
      expect(image.alt).toBe(alt);
      const response = await onSite(image.url, { redirect: "manual" });
      expect(response.status).toBe(200);
      expect(await response.bytes()).toEqual(Uint8Array.fromBase64(png));
    }
  };
  const replace = async (name: string, png: string, alt: string) => {
    const { id: by } = await upload(olga, name, png);
    await olga.call("media.replace", { id: owl, by, alt: { en: alt } });
  };
  await olga.call("media.change", { id: owl, name: "owl.png", alt: { en: "An owl" }, focus });
  await checkPages(pixel, "An owl");
  await replace("kite.png", kite, "A kite");
  await checkPages(kite, "A kite");
  await replace("crow.png", crow, "A crow");
  await checkPages(crow, "A crow");
  const now = await olga.call("media.open", { id: owl });
  expect(now).toMatchObject({
    medium: { name: "crow.png", alt: { en: "A crow" } },
    former: [{ name: "kite.png" }, { name: "owl.png" }],
    uses: expect.arrayContaining([
      expect.objectContaining({ title: "Birds", state: "online", alt: [], follows: true }),
      expect.objectContaining({ title: "Park", state: "online", follows: false }),
    ]),
  });
  const original = now.former.at(-1);
  assert.isDefined(original);
  const shown = await olga.get(original.url);
  expect(await shown.bytes()).toEqual(Uint8Array.fromBase64(pixel));
  expect(shown.headers.get("Content-Disposition")).toContain("owl.png");
  expect(shown.headers.get("Cache-Control")).toBe("private, no-cache");
  expect((await onSite(original.url, { redirect: "manual" })).headers.get("Location")).toBe(
    now.medium.url,
  );
  await olga.call("media.bring_back", { id: owl, former: original.id });
  await checkPages(pixel, "An owl");
  expect(await olga.call("media.open", { id: owl })).toMatchObject({
    medium: { name: "owl.png", alt: { en: "An owl" } },
    former: [{ name: "crow.png" }, { name: "kite.png" }],
  });
  const page = await olga.call("content.open", nameOf("birds"));
  expect(page.languages[0]?.values).toMatchObject({
    photo: { $image: { id: owl, url: expect.stringContaining("owl.png") } },
  });
});

it("knows a replacement that is sent again, and keeps what a colleague did since", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: owl } = await upload(olga, "owl.png");
  await olga.call("media.add", { ids: [owl] });
  const { id: hers } = await upload(olga, "hero.png");
  const replace = async (by: string, alt: string) =>
    olga.call("media.replace", { id: owl, by, alt: { en: alt } });
  await replace(hers, "Her hero");
  await replace(hers, "Her hero");
  const oscar = await openAsColleague(olga, "Oscar", "editor");
  const said = { en: "A hero on a horse" };
  await oscar.call("media.change", { id: owl, name: "hero.png", alt: said, focus });
  await expect(replace(hers, "Her hero")).rejects.toMatchObject({
    code: "condition",
    message: expect.stringContaining("in its place already"),
  });
  const now = await olga.call("media.open", { id: owl });
  expect(now).toMatchObject({ medium: { alt: said }, former: [{ name: "owl.png" }] });
  const former = now.former[0]?.id ?? "";
  await olga.call("media.bring_back", { id: owl, former });
  await olga.call("media.bring_back", { id: owl, former });
  expect((await olga.call("media.open", { id: owl })).former).toMatchObject([{ name: "hero.png" }]);

  const { id: his } = await upload(oscar, "hero.png");
  await oscar.call("media.replace", { id: owl, by: his, alt: { en: "His hero" } });
  await expect(replace(hers, "Her hero")).rejects.toMatchObject({ code: "not_found" });
  expect((await olga.call("media.open", { id: owl })).medium.alt).toEqual({ en: "His hero" });
});

it("puts the smallest and the oldest files first on request, across pages", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: owl } = await upload(olga, "owl.png");
  await advanceTo(Date.now() + 60_000);
  const { id: letter } = await uploadPdf(olga, "letter.pdf");
  await olga.call("media.add", { ids: [owl, letter] });
  const inOrder = async (orderBy: "newest" | "oldest" | "largest" | "smallest") => {
    const first = await olga.call("media.list", { ...wanted, orderBy, limit: 1 });
    const second = await olga.call("media.list", {
      ...wanted,
      orderBy,
      limit: 1,
      cursor: first.nextCursor,
    });
    return [...first.items, ...second.items].map(({ name }) => name);
  };
  expect(await inOrder("smallest")).toEqual(["letter.pdf", "owl.png"]);
  expect(await inOrder("largest")).toEqual(["owl.png", "letter.pdf"]);
  expect(await inOrder("oldest")).toEqual(["owl.png", "letter.pdf"]);
  expect(await inOrder("newest")).toEqual(["letter.pdf", "owl.png"]);
});

it("replaces no picture that something beside the website holds", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: owl } = await upload(olga, "owl.png");
  await olga.call("media.add", { ids: [owl] });
  await olga.call("email.set_logo", { file: owl });
  const { id: by } = await upload(olga, "kite.png");
  await expect(olga.call("media.replace", { id: owl, by, alt: {} })).rejects.toMatchObject({
    code: "in_use",
  });
  expect(await olga.call("media.open", { id: owl })).toMatchObject({
    medium: { name: "owl.png" },
    isHeld: true,
  });
});

it("changes nothing that visitors see for somebody who may not publish", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const wes = await openAsColleague(olga, "Wes", "writer");
  const { id: owl } = await upload(olga, "owl.png");
  const photo = { $image: { id: owl, alt: "" } };
  const draft = await save(olga, "birds", { title: "Birds", photo });
  const attempts = [
    async () => wes.call("media.change", { id: owl, name: "CLOSED.png", alt: {}, focus }),
    async () => {
      const { id: by } = await upload(wes, "crow.png");
      return wes.call("media.replace", { id: owl, by, alt: {} });
    },
    async () => {
      const { former } = await wes.call("media.open", { id: owl });
      return wes.call("media.bring_back", { id: owl, former: former[0]?.id ?? "" });
    },
  ];
  // It is only a draft, and he writes drafts.
  for (const attempt of attempts) await attempt();
  const { state } = await olga.call("content.open", nameOf("birds"));
  const revision = state?.revision ?? draft.revision;
  const languages = ["en"];
  const refused = async () => {
    expect(await wes.call("media.open", { id: owl })).toMatchObject({ canChange: false });
    for (const attempt of attempts)
      await expect(attempt()).rejects.toMatchObject({ code: "not_allowed" });
  };
  const request = await wes.call("content.ask_review", { ...nameOf("birds"), languages, revision });
  await refused();
  await olga.call("content.schedule", {
    ...nameOf("birds"),
    languages,
    revision: request.revision,
    at: Date.now() + 86_400_000,
  });
  await refused();
  const { state: planned } = await olga.call("content.open", nameOf("birds"));
  await olga.call("content.publish", {
    ...nameOf("birds"),
    languages,
    revision: planned?.revision ?? "",
  });
  await refused();
});

it("lets nobody publish a picture that a colleague has replaced since they looked", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const wes = await openAsColleague(olga, "Wes", "writer");
  const { id: owl } = await upload(olga, "owl.png");
  const photo = { $image: { id: owl, alt: "" } };
  const { revision } = await save(olga, "birds", { title: "Birds", photo });
  const { id: by } = await upload(wes, "crow.png");
  await wes.call("media.replace", { id: owl, by, alt: {} });
  const publish = async (seen: string) =>
    olga.call("content.publish", { ...nameOf("birds"), languages: ["en"], revision: seen });
  await expect(publish(revision)).rejects.toMatchObject({ code: "condition" });
  const { state } = await olga.call("content.open", nameOf("birds"));
  expect(state?.lastStep).toMatchObject({ did: "replace_picture", by: "Wes", isYours: false });
  await publish(state?.revision ?? "");
});

const linkTo = (href: string) => ({
  $text: {
    document: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "The menu", marks: [{ type: "link", attrs: { href } }] }],
        },
      ],
    },
    plain: "",
  },
});

it("counts a link in a text as a use, and leads it to the file that replaced the first", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: menu } = await uploadPdf(olga, "menu.pdf");
  await olga.call("media.add", { ids: [menu] });
  const { medium } = await olga.call("media.open", { id: menu });
  const body = linkTo(`https://studio.example${medium.url}#page=4`);
  await save(olga, "lunch", { title: "Lunch", body });
  await expect(olga.call("media.delete", { ids: [menu] })).rejects.toThrow('needed in "Lunch"');

  const { id: by } = await uploadPdf(olga, "new-menu.pdf");
  await olga.call("media.replace", { id: menu, by, alt: {} });
  const opened = await olga.call("content.open", nameOf("lunch"));
  const [english] = opened.languages;
  expect(JSON.stringify(english?.values.body)).toContain('new-menu.pdf#page=4"');
  // The same text again, as the editor sends it, still holds the file.
  await save(olga, "lunch", { body: english?.values.body ?? null }, opened.state?.revision ?? null);
  expect(await olga.call("media.open", { id: menu })).toMatchObject({ uses: [{ title: "Lunch" }] });
});

it("counts the address of a file in a field for a web address as a use", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id } = await uploadPdf(olga, "menu.pdf");
  await olga.call("media.add", { ids: [id] });
  const { medium } = await olga.call("media.open", { id });
  const menu = `https://studio.example${medium.url}`;
  const { revision } = await save(olga, "lunch", { title: "Lunch", menu });
  await expect(olga.call("media.delete", { ids: [id] })).rejects.toThrow('needed in "Lunch"');
  await save(olga, "lunch", { menu: "https://example.com/menu.pdf" }, revision);
  await olga.call("media.delete", { ids: [id] });
});

it("takes the subtitles away with the recording that they are of, and brings them back with it", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const record = async (name: string) =>
    olga.upload(new File(["sound"], name, { type: "audio/mpeg" }), {
      accepts: { image: false, types: null, maxMb: null },
    });
  const { id: talk } = await record("talk.mp3");
  const lines = [{ at: 0, end: 2, text: "Good evening" }];
  await save(olga, "talk", {
    title: "Talk",
    talk: { $stored: { id: talk } },
    words: { $lines: lines },
  });
  const words = async () => {
    const { languages } = await olga.call("content.open", nameOf("talk"));
    return languages[0]?.values.words;
  };
  expect(await words()).toMatchObject({ $transcript: { lines } });
  await olga.call("media.replace", { id: talk, by: (await record("new.mp3")).id, alt: {} });
  expect(await words()).toBeNull();
  const { former } = await olga.call("media.open", { id: talk });
  await olga.call("media.bring_back", { id: talk, former: former[0]?.id ?? "" });
  expect(await words()).toMatchObject({ $transcript: { lines } });
});

it("names the page that requires a PDF and keeps its file when a replacement fails", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: menu } = await uploadPdf(olga, "menu.pdf");
  const file = { $stored: { id: menu } };
  await save(olga, "breakfast", { title: "Breakfast", talk: file });
  await save(olga, "lunch", { title: "Lunch", letter: file });
  const { id: owl } = await upload(olga, "owl.png");
  const replace = olga.call("media.replace", { id: menu, by: owl, alt: {} });
  await expect(replace).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringContaining("Lunch"),
  });
  await expect(replace).rejects.toThrow("application/pdf");
  expect(await olga.call("media.open", { id: menu })).toMatchObject({
    medium: { name: "menu.pdf" },
    former: [],
    accepts: { image: false, types: ["application/pdf"], maxMb: null },
  });
});

it("hides a file from somebody who may read none of the pages that have it", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: secret } = await upload(olga, "secret.png");
  const inBoard = { collection: "board", id: "march" };
  const written = { language: "en", seo: null, revision: null };
  const values = { subject: "The headmaster", photo: { $image: { id: secret, alt: "" } } };
  const draft = await olga.call("content.save_draft", { ...inBoard, ...written, values });
  const rae = await openAsColleague(olga, "Rae", "reporter");
  expect((await rae.call("media.list", wanted)).items).toEqual([]);
  for (const attempt of [
    rae.call("media.open", { id: secret }),
    rae.call("media.change", { id: secret, name: "x.png", alt: {}, focus }),
    rae.call("media.delete", { ids: [secret] }),
  ])
    await expect(attempt).rejects.toMatchObject({ code: "not_found" });

  // Once a page of hers has it too, she sees it, and not what the other one is called.
  await save(olga, "birds", { title: "Birds", photo: { $image: { id: secret, alt: "" } } });
  expect(await rae.call("media.open", { id: secret })).toMatchObject({
    uses: [{ title: "Birds" }],
    hidden: 1,
  });
  await expect(rae.call("media.delete", { ids: [secret] })).rejects.toThrow(
    "a page that your role doesn't show",
  );

  // Once no page has it, it is still a picture of both.
  const { state } = await olga.call("content.open", nameOf("birds"));
  await olga.call("content.save_draft", {
    ...inBoard,
    ...written,
    values: { photo: null },
    revision: draft.revision,
  });
  await save(olga, "birds", { photo: null }, state?.revision ?? null);
  expect((await rae.call("media.list", wanted)).items).toHaveLength(1);

  const { id: other } = await upload(olga, "other.png");
  const march = await olga.call("content.open", inBoard);
  const withOther = await olga.call("content.save_draft", {
    ...inBoard,
    ...written,
    values: { photo: { $image: { id: other, alt: "" } } },
    revision: march.state?.revision ?? null,
  });
  await olga.call("content.save_draft", {
    ...inBoard,
    ...written,
    values: { photo: null },
    revision: withOther.revision,
  });
  // Only the board has ever had this one.
  expect((await rae.call("media.list", wanted)).items).toHaveLength(1);
  await expect(rae.call("media.open", { id: other })).rejects.toMatchObject({ code: "not_found" });
});

it("shows no file of a record or of a private field, and changes none that a record has", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: owl } = await upload(olga, "owl.png");
  const { id: scarf } = await upload(olga, "scarf.png");
  const lost = async (file: string) =>
    olga.call("records.create", {
      collection: "lost",
      id: crypto.randomUUID(),
      values: { what: "A thing", photo: { $image: { id: file, alt: "" } } },
    });
  await lost(scarf);
  await save(olga, "birds", { title: "Birds", photo: { $image: { id: owl, alt: "" } } });
  const { items, size } = await olga.call("media.list", wanted);
  expect(items.map(({ id }) => id)).toEqual([owl]);
  expect(size.files).toBe(1);

  await lost(owl);
  const { id: kite } = await upload(olga, "kite.png");
  await expect(olga.call("media.replace", { id: owl, by: kite, alt: {} })).rejects.toMatchObject({
    code: "in_use",
  });
});

it("takes no file onto a page that a record or a private field has", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { id: scarf } = await upload(olga, "scarf.png");
  const { id: passport } = await upload(olga, "passport.png");
  await olga.call("records.create", {
    collection: "lost",
    id: crypto.randomUUID(),
    values: { what: "A scarf", photo: { $image: { id: scarf, alt: "" } } },
  });
  const { revision } = await save(olga, "birds", {
    title: "Birds",
    scan: { $stored: { id: passport } },
  });
  for (const id of [scarf, passport]) {
    const photo = { $image: { id, alt: "" } };
    await expect(save(olga, "birds", { photo }, revision)).rejects.toMatchObject({
      code: "invalid",
      problems: [{ field: "photo", message: expect.stringContaining("isn't public") }],
    });
    const seo = { title: null, description: null, image: photo };
    await expect(
      olga.call("content.save_draft", {
        ...nameOf("bees"),
        language: "en",
        values: {},
        seo,
        revision: null,
      }),
    ).rejects.toMatchObject({ code: "invalid" });
  }
  expect((await olga.call("media.list", wanted)).items).toEqual([]);
});

it("reading an article leaves no guest cookie for its private attachment", async () => {
  await openSite(newspaper);
  const owner = await openAsOwner();
  const { id } = await uploadPdf(owner, "notes.pdf");
  const draft = await save(owner, "birds", { title: "Birds", scan: { $stored: { id } } });
  await owner.call("content.publish", {
    ...nameOf("birds"),
    languages: ["en"],
    revision: draft.revision,
  });
  const response = await askAsSite(
    "data.get",
    {
      collection: "articles",
      by: { id: "birds" },
      language: "en",
      include: [],
      withPrivate: false,
    },
    null,
    { guest: "reader" },
  );
  const { ok } = await response.json<{ ok: Json }>();
  expect(ok).toMatchObject({ title: "Birds" });
  expect(ok).not.toHaveProperty("scan");
  expect(response.headers.has("Pakshi-Remember-Guest")).toBe(false);
});

it("keeps the scheduled English photo and text when French goes online first", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const article = nameOf("birds");
  const { id } = await upload(olga, "owl.png");
  const photo = { $image: { id, alt: "Owl" } };
  const first = await save(olga, "birds", { title: "Owls", photo });
  const at = Date.now() + 86_400_000;
  const plan = await olga.call("content.schedule", {
    ...article,
    languages: ["en"],
    at,
    revision: first.revision,
  });
  const later = await save(olga, "birds", { title: "Private notes", photo: null }, plan.revision);
  const french = await olga.call("content.save_draft", {
    ...article,
    language: "fr",
    values: { title: "Hiboux" },
    seo: null,
    revision: later.revision,
  });
  const online = await olga.call("content.publish", {
    ...article,
    languages: ["fr"],
    revision: french.revision,
  });
  expect(online.scheduled).toMatchObject({
    at,
    languages: ["en"],
    revision: first.revision,
    isOld: true,
  });
  expect((await olga.call("media.open", { id })).uses).toMatchObject([{ state: "planned" }]);
  await expect(olga.call("media.delete", { ids: [id] })).rejects.toMatchObject({ code: "in_use" });
  await advanceTo(at + 1);
  const { state } = await olga.call("content.open", article);
  expect(state).toMatchObject({
    scheduled: null,
    draftRevision: french.draftRevision,
    rewritten: ["en"],
  });
  const published = await olga.call("content.online", {
    ...article,
    revision: state?.revision ?? "",
  });
  expect(published.languages).toMatchObject([
    { language: "en", values: { title: "Owls", photo } },
    { language: "fr", values: { title: "Hiboux", photo } },
  ]);
});
