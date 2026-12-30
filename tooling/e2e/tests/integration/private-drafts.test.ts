import { content, defineSite, field, single } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, assert, expect, it } from "vitest";

const guest = { name: field.text(), code: field.text({ private: true }) };
const site = defineSite({
  name: "Radio",
  timeZone: "Europe/London",
  languages: ["en", "fr"],
  data: {
    shows: content({
      fields: {
        host: field.group({ fields: guest }),
        guests: field.list({ fields: guest }),
        schedule: field.blocks({
          translated: true,
          types: { interview: guest, break: { minutes: field.number() } },
        }),
      },
    }),
    stories: content({
      fields: {
        body: field.richText({ blocks: { interview: { guest: field.group({ fields: guest }) } } }),
      },
    }),
    home: single({
      fields: {
        contact: field.group({
          fields: { name: field.text(), phone: field.text({ optional: true, private: true }) },
        }),
        studio: field.group({
          fields: { label: field.text({ translated: true }), code: field.text({ private: true }) },
        }),
      },
    }),
  },
});
const local = await startTestSite(site);
afterAll(() => local.stop());
const code = await local.visitor();
const { drafts } = site.system.data.shows;
const home = site.system.data.home.drafts;
const en = { language: "en" } as const;
const fr = { language: "fr" } as const;
const opened = { ...en, withPrivate: true } as const;
const hidden = { code: "invalid", fix: expect.stringContaining("withPrivate: true") };

it("keeps a host's private code until the author sends the whole group or clears it", () =>
  code.run(async () => {
    const { id } = await drafts.create({ host: { name: "Jay", code: "123" } }, en);
    const show = await drafts.get({ id }, en);
    assert.isNotNull(show);
    expect(show.host).toEqual({ name: "Jay" });
    await expect(
      drafts.update(id, { host: { ...show.host, name: "Kim" } }, en),
    ).rejects.toMatchObject(hidden);

    const saved = await drafts.get({ id }, opened);
    assert.isNotNull(saved);
    expect(saved.host).toEqual({ name: "Jay", code: "123" });
    const edited = await drafts.update(id, { host: { ...saved.host, name: "Kim" } }, opened);
    expect(edited.host).toEqual({ name: "Kim", code: "123" });
    await drafts.update(id, { host: { code: null } }, en);
    const unfinished = await drafts.update(id, { host: { name: "Pat" } }, opened);
    expect(unfinished.host).toEqual({ name: "Pat", code: null });
  }));

it("protects a guest by ID after a move but lets the author remove that guest", () =>
  code.run(async () => {
    const show = await drafts.create(
      { guests: [{ name: "Jay", code: "123" }, { name: "Pat" }] },
      en,
    );
    const [jay, pat] = show.guests;
    assert.isDefined(jay);
    assert.isDefined(pat);
    await expect(
      drafts.update(show.id, { guests: [pat, { ...jay, name: "Kim" }] }, en),
    ).rejects.toMatchObject(hidden);
    expect((await drafts.get({ id: show.id }, opened))?.guests).toEqual([
      { ...jay, code: "123" },
      { ...pat, code: null },
    ]);
    const updated = await drafts.update(show.id, { guests: [{ name: "Kim" }, pat] }, opened);
    expect(updated.guests).toMatchObject([
      { name: "Kim", code: null },
      { name: "Pat", code: null },
    ]);
  }));

it("checks only the matching block in the language being edited", () =>
  code.run(async () => {
    const show = await drafts.create({ schedule: [{ type: "interview", code: "123" }] }, en);
    const [slot] = show.schedule;
    assert.isDefined(slot);
    await drafts.update(show.id, { schedule: show.schedule }, fr);
    await expect(drafts.update(show.id, { schedule: show.schedule }, en)).rejects.toMatchObject(
      hidden,
    );
    expect((await drafts.get({ id: show.id }, opened))?.schedule).toMatchObject([{ code: "123" }]);
    const changed = await drafts.update(
      show.id,
      { schedule: [{ id: slot.id, type: "break" }] },
      en,
    );
    expect(changed.schedule).toEqual([{ id: slot.id, type: "break", minutes: null }]);
  }));

it("protects a single's private phone while allowing a translated label to keep its shared code", () =>
  code.run(async () => {
    const page = await home.update(
      {
        contact: { name: "Jay", phone: "123" },
        studio: { label: "Studio", code: "456" },
      },
      en,
    );
    await expect(home.update({ contact: page.contact }, en)).rejects.toMatchObject(hidden);
    const translated = await home.update(
      { studio: { label: "Salle" } },
      { ...fr, withPrivate: true },
    );
    expect(translated.studio).toEqual({ label: "Salle", code: "456" });
    expect(translated.contact).toEqual({ name: "Jay", phone: "123" });
    const edited = await home.update({ contact: { ...translated.contact, phone: "789" } }, opened);
    expect(edited.contact).toEqual({ name: "Jay", phone: "789" });
    const cleared = await home.update({ contact: null }, opened);
    expect(cleared.contact.phone).toBeNull();
  }));

it("protects a private value in a group inside a formatted text block", async () => {
  const { id } = await local.publish(
    "stories",
    {
      body: [{ type: "interview", guest: { name: "Jay", code: "123" } }],
    },
    en,
  );
  await code.run(async () => {
    const stories = site.system.data.stories.drafts;
    const story = await stories.get({ id }, en);
    assert.isNotNull(story);
    await expect(stories.update(id, { body: story.body }, en)).rejects.toMatchObject(hidden);
    const saved = await stories.get({ id }, opened);
    assert.isNotNull(saved);
    expect(saved.body).toMatchObject({
      document: { content: [{ attrs: { values: { guest: { code: "123" } } } }] },
    });
    await stories.update(id, { body: saved.body }, en);
  });
});
