import { expect, it } from "vitest";

import {
  advanceTo,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
  type Studio,
} from "../support/studio.ts";

const translated = true;
const newspaper = siteOf({
  languages: ["en", "fr"],
  collections: {
    articles: {
      made: "content",
      path: "/$language/news/$slug",
      fields: {
        title: { kind: "text", translated },
        slug: { kind: "slug", from: "title", translated },
        photo: { kind: "image", optional: true },
        scan: { kind: "file", optional: true, private: true },
      },
    },
    lost: {
      made: "records",
      fields: { what: { kind: "text" }, photo: { kind: "image", optional: true } },
    },
  },
});

const pixel =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const upload = async (studio: Studio, name: string) =>
  studio.upload(new File([Uint8Array.fromBase64(pixel)], name, { type: "image/png" }), {
    accepts: { image: true, types: null, maxMb: null },
  });

const nameOf = (id: string) => ({ collection: "articles", id });
const save = async (
  studio: Studio,
  id: string,
  values: { readonly [name: string]: string | { $image: { id: string; alt: string } } | null },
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

it("replaces a picture on every page, and what visitors see only for whoever may publish", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const wes = await openAsColleague(olga, "Wes", "writer");
  const { id: owl } = await upload(olga, "owl.png");
  const photo = { $image: { id: owl, alt: "An owl" } };
  const { revision } = await save(olga, "birds", { title: "Birds", photo });
  const replace = async (studio: Studio, name: string) =>
    studio.call("media.replace", { id: owl, by: (await upload(studio, name)).id });
  await replace(wes, "kite.png");

  await olga.call("content.publish", { ...nameOf("birds"), languages: ["en"], revision });
  expect(await wes.call("media.open", { id: owl })).toMatchObject({ canReplace: false });
  await expect(replace(wes, "crow.png")).rejects.toMatchObject({ code: "not_allowed" });
  await replace(olga, "crow.png");
  const now = await olga.call("content.open", nameOf("birds"));
  expect(now.languages[0]?.values).toMatchObject({
    photo: { $image: { id: owl, alt: "An owl", url: expect.stringContaining("crow.png") } },
  });
  expect(await olga.call("media.open", { id: owl })).toMatchObject({
    former: { name: "kite.png" },
  });
  await olga.call("media.bring_back", { id: owl });
  expect(await olga.call("media.open", { id: owl })).toMatchObject({
    medium: { name: "kite.png" },
    former: { name: "crow.png" },
  });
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
  await expect(olga.call("media.replace", { id: owl, by: kite })).rejects.toMatchObject({
    code: "in_use",
  });
});
