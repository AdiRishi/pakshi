import { expect, it } from "vitest";

import { listing, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("names a record without a required text by what it has to point at", async () => {
  await openSite(
    siteOf({
      languages: ["en", "fr"],
      collections: {
        songs: { made: "content", fields: { title: { kind: "text", translated: true } } },
        lessons: {
          made: "records",
          fields: {
            songId: { kind: "reference", to: "songs", whenDeleted: "delete" },
            day: { kind: "date" },
            teacher: { kind: "text", optional: true },
          },
        },
        recordings: {
          made: "records",
          fields: { lessonId: { kind: "reference", to: "lessons" }, minutes: { kind: "number" } },
        },
      },
    }),
  );
  const olga = await openAsOwner();
  /** Writes a title in each of these languages, and publishes it there. */
  const publish = async (id: string, titles: Record<string, string>) => {
    const song = { collection: "songs", id };
    let revision: string | null = null;
    for (const [language, title] of Object.entries(titles)) {
      const change = { language, values: { title }, seo: null };
      const saved: { revision: string } = await olga.call("content.save_draft", {
        ...song,
        ...change,
        revision,
      });
      ({ revision } = saved);
    }
    const languages = Object.keys(titles);
    if (revision === null) throw new Error("A song needs a title.");
    return olga.call("content.publish", { ...song, languages, revision });
  };
  await publish("raga", { en: "Morning raga", fr: "Raga du matin" });
  const lullaby = await publish("lullaby", { fr: "Berceuse" });
  const lesson = (id: string, values: Record<string, string>) =>
    olga.call("records.create", { collection: "lessons", id, values });
  await lesson("first", { songId: "raga", day: "2027-03-01", teacher: "Meera" });
  await lesson("second", { songId: "lullaby", day: "2027-03-02" });
  await olga.call("records.create", {
    collection: "recordings",
    id: "homework",
    values: { lessonId: "first", minutes: 4 },
  });

  const titles = async (collection: string, search: string | null = null) => {
    const list = { ...listing, collection, show: "all", search } as const;
    return (await olga.call("records.list", list)).items.map(({ title }) => title);
  };
  expect(await titles("lessons")).toEqual(["Berceuse", "Morning raga"]);
  expect(await titles("lessons", "raga")).toEqual(["Morning raga"]);
  expect(await titles("recordings")).toEqual(["Morning raga"]);

  // The lesson goes with its song, and staff still have to recognise it.
  await olga.call("content.delete", {
    collection: "songs",
    id: "lullaby",
    revision: lullaby.revision,
  });
  const deleted = { ...listing, collection: "lessons", show: "deleted" } as const;
  expect((await olga.call("records.list", deleted)).items).toMatchObject([{ title: "Berceuse" }]);
});
