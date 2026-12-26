import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import { env } from "cloudflare:workers";
import { content, defineSite, field, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A small paper",
  timeZone: "Europe/London",
  languages: ["en", "fr"],
  data: {
    articles: content({
      path: "/$language/news/$slug",
      fields: {
        title: field.text({ translated: true }),
        slug: field.slug({ from: "title", translated: true }),
        desk: field.select({ options: ["City", "Sport"] }),
        photo: field.image({ optional: true }),
        notes: field.file({ optional: true }),
        source: field.text({ private: true }),
        facts: field.list({ optional: true, fields: { text: field.text() } }),
      },
    }),
    releases: records({ fields: { headline: field.text() } }),
  },
});
site.action("releases", "prepare", {
  label: "Prepare",
  needs: "any staff",
  async run({ record }) {
    await site.system.data.articles.drafts.create({ title: record.headline }, { language: "en" });
  },
});
const { drafts } = site.system.data.articles;

const local = await startTestSite(site);
afterAll(() => local.stop());
/** The site's own code, which runs in some request. */
const code = await local.visitor();
const send = (request: Request) => env.RUNTIME.fetch(request);
const runtime = connectToRuntime({ send, address: "http://127.0.0.1", leave: async () => null });
const staff = createStaffClient({ send: runtime.askAsStaff });
const refused = { code: "condition" };

const pixel = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (one) => one.charCodeAt(0),
);

async function revisionOf(id: string) {
  const { state } = await staff.call("content.open", { collection: "articles", id });
  if (!state) throw new Error("Studio has no such draft.");
  return state.revision;
}

it("goes on with the draft of a key, until staff have changed it", () =>
  code.run(async () => {
    const en = { language: "en", key: "press:1" } as const;
    const first = await drafts.create({ title: "Storm", source: "The harbour" }, en);
    expect(first).toMatchObject({ title: "Storm", desk: null });
    expect(first).not.toHaveProperty("source");
    const revision = await revisionOf(first.id);

    await drafts.create({ title: "Storm", source: "The harbour" }, en);
    expect(await revisionOf(first.id)).toBe(revision);
    const french = await drafts.create(
      { title: "Tempête", desk: "City" },
      { ...en, language: "fr" },
    );
    expect(french.id).toBe(first.id);
    expect(await drafts.get({ key: "press:1" }, { language: "en", withPrivate: true })).toEqual({
      ...first,
      desk: "City",
      source: "The harbour",
    });

    await staff.call("content.save_draft", {
      collection: "articles",
      id: first.id,
      language: "en",
      values: { title: "Storm over the harbour" },
      seo: null,
      revision: await revisionOf(first.id),
    });
    await expect(drafts.create({ title: "Storm, again" }, en)).rejects.toMatchObject(refused);
    const { title, desk } = await drafts.update(first.id, { desk: "Sport" }, { language: "en" });
    expect([title, desk]).toEqual(["Storm over the harbour", "Sport"]);
  }));

it("never takes away words of staff, however soon after code writes", () =>
  code.run(async () => {
    const en = { language: "en", key: "press:3" } as const;
    const { id } = await drafts.create({ title: "Machine" }, en);
    const write = async (title: string) =>
      staff.call("content.save_draft", {
        collection: "articles",
        id,
        language: "en",
        values: { title },
        seo: null,
        revision: await revisionOf(id),
      });
    const words = ["A careful headline", "A better one"];
    for (const title of words) {
      await write(title);
      await drafts.update(id, { title: "Machine again" }, { language: "en" });
    }
    await expect(drafts.create({ title: "Machine, once more" }, en)).rejects.toMatchObject(refused);
    const versions = await staff.call("content.versions", { collection: "articles", id });
    expect(versions.map(({ title }) => title)).toEqual(expect.arrayContaining(words));
  }));

it("keeps the words of staff through days in which a job writes every hour", async () => {
  const en = { language: "en" } as const;
  const { id } = await code.run(() => drafts.create({ title: "Machine" }, en));
  const entry = { collection: "articles", id };
  await staff.call("content.save_draft", {
    ...entry,
    ...en,
    values: { title: "What staff wrote" },
    seo: null,
    revision: await revisionOf(id),
  });
  for (let hour = 0; hour < 60; hour += 1) {
    await local.advance("61 minutes");
    await code.run(() => drafts.update(id, { title: `Machine ${hour}` }, en));
  }
  const versions = await staff.call("content.versions", entry);
  const theirs = versions.find(({ title }) => title === "What staff wrote");
  await staff.call("content.restore_version", {
    ...entry,
    number: theirs?.number ?? 0,
    revision: await revisionOf(id),
  });
  expect(await code.run(() => drafts.get({ id }, en))).toMatchObject({ title: "What staff wrote" });
}, 30_000);

it("saves nothing if a job brings the same list and the same picture again", () =>
  code.run(async () => {
    const photo = () => new File([pixel], "harbour.png", { type: "image/png" });
    const bring = () =>
      drafts.create(
        { title: "Harbour", photo: photo(), facts: [{ text: "Old" }, { text: "Deep" }] },
        { language: "en", key: "press:4" },
      );
    const first = await bring();
    const revision = await revisionOf(first.id);
    expect(await bring()).toEqual(first);
    expect(await revisionOf(first.id)).toBe(revision);
  }));

it("puts no file into a field that refuses it, also if another field has it", () =>
  code.run(async () => {
    const notes = new File(["%PDF-1.7"], "notes.pdf", { type: "application/pdf" });
    const { id } = await drafts.create({ title: "Report", notes }, { language: "en" });
    await expect(drafts.update(id, { photo: notes }, { language: "en" })).rejects.toMatchObject({
      code: "invalid",
    });
  }));

it("shows visitors nothing of a draft, and leaves what is online to staff", () =>
  code.run(async () => {
    const { id } = await drafts.create(
      { title: "Fair", desk: "City", source: "A reader" },
      { language: "en" },
    );
    const online = async () =>
      (await site.system.data.articles.get({ id }, { language: "en" }))?.title ?? null;
    expect(await online()).toBeNull();
    await staff.call("content.publish", {
      collection: "articles",
      id,
      languages: ["en"],
      revision: await revisionOf(id),
    });
    await drafts.update(id, { title: "Fair moved" }, { language: "en" });
    expect(await online()).toBe("Fair");
    const { items } = await drafts.list({
      where: { desk: "City" },
      language: "en",
      limit: 10,
    });
    expect(items).toMatchObject([{ id, title: "Fair moved" }]);
    await expect(drafts.delete(id)).rejects.toMatchObject(refused);
  }));

it("makes a draft no second time once it is deleted", () =>
  code.run(async () => {
    const again = async () => drafts.create({ title: "Old" }, { language: "en", key: "press:2" });
    const { id } = await again();
    await drafts.delete(id);
    expect(await drafts.get({ id }, { language: "en" })).toBeNull();
    await expect(again()).rejects.toMatchObject(refused);
  }));

it("names in the log what a button has drafted", async () => {
  const { id } = await code.run(() =>
    site.system.data.releases.create({ headline: "Bridge opens" }),
  );
  await local.press("releases", "prepare", id);
  const { items } = await staff.call("activity.list", { search: null, cursor: null, limit: 5 });
  expect(items.map(({ says }) => says)).toContain(
    'Wrote on Bridge opens, with the button "Prepare"',
  );
});
