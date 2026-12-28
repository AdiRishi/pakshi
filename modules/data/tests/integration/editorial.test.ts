import { afterEach, expect, it, vi } from "vitest";

import { collection, openSite, signedInAs, siteOf } from "../site.ts";

afterEach(() => vi.useRealTimers());

const article = { collection: "articles", id: "summer" };
const visitor = signedInAs(null);

async function newsroom() {
  const site = await openSite(
    siteOf(
      {
        articles: collection(
          "content",
          {
            title: { kind: "text", translated: true },
            section: { kind: "text" },
            slug: { kind: "slug", from: "title", translated: true },
          },
          { path: "/$language/$slug" },
        ),
      },
      { languages: ["en", "fr", "hi"] },
    ),
  );
  const { staff } = site;
  const save = (revision: string | null, language: string, title: string, section?: string) =>
    staff("content.save_draft", {
      ...article,
      language,
      revision,
      values: { title, ...(section && { section }) },
      seo: { title, description: null, image: null },
    });
  const english = await save(null, "en", "Summer", "News");
  const french = await save(english.revision, "fr", "Été");
  const live = await staff("content.publish", {
    ...article,
    languages: ["en", "fr"],
    revision: french.revision,
  });
  const read = (language: string) => site.get("articles", "summer", { language }, visitor);
  return { site, staff, save, live, read };
}

it("discards to each live translation and can undo to the exact draft it replaced", async () => {
  const { staff, save, live, read } = await newsroom();
  const pending = await save(live.revision, "fr", "Vacances");
  const next = await save(pending.revision, "en", "Holidays", "Travel");
  const published = await staff("content.publish", {
    ...article,
    languages: ["en"],
    revision: next.revision,
  });
  const hindi = await save(published.revision, "hi", "गर्मी");
  const input = { ...article, revision: hindi.revision };
  expect((await staff("content.online", input)).languages).toMatchObject([
    { language: "en", values: { title: "Holidays", section: "Travel" } },
    { language: "fr", values: { title: "Été", section: "Travel" }, seo: { title: "Été" } },
  ]);
  const { state, undo } = await staff("content.discard", input);
  expect(state.changed).toEqual([]);
  expect((await staff("content.open", article)).languages).toMatchObject([
    { values: { title: "Holidays", section: "Travel" } },
    { values: { title: "Été", section: "Travel" }, seo: { title: "Été" } },
    { values: { title: "गर्मी" } },
  ]);
  await expect(staff("content.discard", input)).rejects.toMatchObject({ code: "condition" });
  await staff("content.restore_version", { ...article, revision: state.revision, number: undo });
  expect((await staff("content.open", article)).languages).toMatchObject([
    { values: { title: "Holidays" } },
    { values: { title: "Vacances" }, seo: { title: "Vacances" } },
    { values: { title: "गर्मी" } },
  ]);
  expect(await read("fr")).toMatchObject({ title: "Été", section: "Travel" });
  expect(await read("hi")).toBeNull();
});

it("undoes a discard even if another version already held that draft", async () => {
  const { staff, save, live } = await newsroom();
  const pending = await save(live.revision, "fr", "Vacances");
  const { revision } = await staff("content.publish", {
    ...article,
    languages: ["en"],
    revision: pending.revision,
  });
  const { state, undo } = await staff("content.discard", { ...article, revision });
  expect(state.changed).toEqual([]);
  const restored = await staff("content.restore_version", {
    ...article,
    revision: state.revision,
    number: undo,
  });
  expect(restored.rewritten).toEqual(["fr"]);
});
