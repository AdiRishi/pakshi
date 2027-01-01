import { shopCollections, type SiteDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import { assert, expect, it } from "vitest";

import { rows, measureDatabaseWork } from "../support/database.ts";
import {
  advanceTo,
  askAsSite,
  listing,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
  settle,
  type Studio,
  setPrices,
} from "../support/studio.ts";

const translated = true;
const newspaper: SiteDefinition = siteOf({
  roles: { helper: { label: "Helper", can: ["bookings.edit"] } },
  languages: ["en", "fr"],
  collections: {
    articles: {
      made: "content",
      path: "/$language/news/$slug",
      fields: {
        title: { kind: "text", translated },
        slug: { kind: "slug", from: "title", translated },
        section: { kind: "select", options: ["News", "Sport"], default: "News" },
        intro: { kind: "text", multiline: true, optional: true, translated },
      },
    },
    bookings: { made: "records", fields: { name: { kind: "text" } } },
    home: { made: "single", fields: { title: { kind: "text", default: "Welcome" } } },
    fees: {
      made: "single",
      label: "Prices",
      fields: { month: { kind: "text", translated }, office: { kind: "text" } },
    },
  },
});

const articles = { collection: "articles", language: "en", show: "all", ...listing } as const;

const write = (studio: Studio, title: string, id: string = crypto.randomUUID()) =>
  studio.call("content.save_draft", {
    collection: "articles",
    id,
    language: "en",
    values: { title },
    seo: null,
    revision: null,
  });

it("never overwrites what a colleague saved in the meantime", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const ravi = await openAsColleague(olga, "Ravi", "editor");
  const entry = { collection: "articles", id: "storm" };
  await write(olga, "Storm", entry.id);

  const [hers, his] = await Promise.all([
    olga.call("content.open", entry),
    ravi.call("content.open", entry),
  ]);
  const change = { ...entry, language: "en", seo: null };
  await olga.call("content.save_draft", {
    ...change,
    values: { title: "A storm is coming" },
    revision: hers.state?.revision ?? null,
  });
  await expect(
    ravi.call("content.save_draft", {
      ...change,
      values: { title: "No storm at all" },
      revision: his.state?.revision ?? null,
    }),
  ).rejects.toMatchObject({ code: "condition" });

  const now = await ravi.call("content.open", entry);
  expect(now.state?.updatedBy).toBe("Olga");
  expect(now.languages[0]?.values).toMatchObject({ title: "A storm is coming" });
  // After looking at her change, his goes on top of it.
  await ravi.call("content.save_draft", {
    ...change,
    values: { intro: "Stay inside." },
    revision: now.state?.revision ?? null,
  });
  const both = await olga.call("content.open", entry);
  expect(both.languages[0]?.values).toMatchObject({
    title: "A storm is coming",
    intro: "Stay inside.",
  });
});

it("rebuilds search from each live translation without historical versions or pending edits", async () => {
  await openSite({ ...newspaper, search: { articles: { title: "fullText" } } });
  const owner = await openAsOwner();
  const writer = await openAsColleague(owner, "Wes", "writer");
  const article = { collection: "articles", id: "weather" };
  const save = (who: Studio, language: string, title: string, revision: string | null) =>
    who.call("content.save_draft", {
      ...article,
      language,
      values: { title },
      seo: null,
      revision,
    });
  const first = await save(owner, "en", "Thunderstorm", null);
  const both = await save(owner, "fr", "Orage", first.revision);
  const live = await owner.call("content.publish", {
    ...article,
    languages: ["en", "fr"],
    revision: both.revision,
  });
  const next = await save(owner, "en", "Sunshine", live.revision);
  const current = await owner.call("content.publish", {
    ...article,
    languages: ["en"],
    revision: next.revision,
  });
  const draft = await save(writer, "fr", "Soleil", current.revision);
  await writer.call("content.ask_review", {
    ...article,
    languages: ["fr"],
    revision: draft.revision,
  });
  const find = async (words: string) =>
    (
      await askAsSite(
        "search.find",
        { mode: "fullText", words, languages: ["fr", "en"], in: ["articles"], limit: 5 },
        null,
        { guest: "reader" },
      )
    ).json();

  // Simulate a lost index after the automatic indexing jobs have finished.
  await settle();
  await rows("DELETE FROM passage_words");
  await rows("DELETE FROM passages");
  expect(await find("Sunshine")).toEqual({ ok: [] });
  expect(await find("Orage")).toEqual({ ok: [] });
  await expect(writer.call("search.rebuild", {})).rejects.toMatchObject({ code: "not_allowed" });
  await owner.call("search.rebuild", {});
  await settle();
  expect(await find("Sunshine")).toMatchObject({
    ok: [{ language: "en", entry: { title: "Sunshine" } }],
  });
  expect(await find("Orage")).toMatchObject({
    ok: [{ language: "fr", entry: { title: "Orage" } }],
  });
  expect(await find("Thunderstorm")).toEqual({ ok: [] });
  expect(await find("Soleil")).toEqual({ ok: [] });
});

it("lets a writer ask for a review, and tells them why it came back", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const ravi = await openAsColleague(olga, "Ravi", "writer");
  const wendy = await openAsColleague(olga, "Wendy", "writer");
  const entry = { collection: "articles", id: "storm" };
  const { revision } = await write(ravi, "Storm", entry.id);
  await expect(
    ravi.call("content.publish", { ...entry, languages: ["en"], revision }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await expect(
    ravi.call("content.ask_review", { ...entry, languages: ["en", "fr"], revision }),
  ).rejects.toMatchObject({ problems: [{ field: "title", language: "fr" }] });

  const request = await ravi.call("content.ask_review", { ...entry, languages: ["en"], revision });
  const notice = { title: "Storm", opens: { place: "entry", ...entry } };
  const waitingFor = async (who: Studio) =>
    (await who.call("attention.list", {})).filter(({ section }) => section === "waiting");
  expect(await waitingFor(olga)).toContainEqual(expect.objectContaining({ ...notice, by: "Ravi" }));
  expect(await waitingFor(ravi)).toEqual([]);
  const asked = await ravi.call("attention.list", {});
  expect(asked.filter(({ section }) => section === "asked")).toMatchObject([notice]);
  const { items } = await olga.call("content.list", { ...articles, show: "review" });
  expect(items).toMatchObject([{ id: "storm", review: { kind: "asked", languages: ["en"] } }]);

  await expect(
    ravi.call("content.send_back", { ...entry, revision: request.revision, note: "Fine by me" }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  const note = "Say where it hits first.";
  const sent = await olga.call("content.send_back", {
    ...entry,
    revision: request.revision,
    note,
  });
  expect(await waitingFor(ravi)).toMatchObject([
    { ...notice, detail: expect.stringContaining(note), by: "Olga" },
  ]);
  expect((await ravi.call("content.open", entry)).state?.review).toMatchObject({
    kind: "sent_back",
    by: "Olga",
    note,
  });
  expect(await waitingFor(wendy)).toEqual([]);
  await expect(
    olga.call("content.send_back", { ...entry, revision: sent.revision, note: "Again" }),
  ).rejects.toMatchObject({
    code: "condition",
  });

  // A colleague who still has the page open hasn't seen that it came back.
  const english = { ...entry, languages: ["en"] };
  await expect(olga.call("content.publish", { ...english, revision })).rejects.toMatchObject({
    code: "condition",
  });
  const again = await ravi.call("content.ask_review", { ...english, revision: sent.revision });
  const online = await olga.call("content.publish", { ...english, revision: again.revision });
  expect(online).toMatchObject({ review: null, published: [{ language: "en" }] });
  expect(await waitingFor(ravi)).toEqual([]);
});

it("lets only whoever asked for a review, or may publish, take that back", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const ravi = await openAsColleague(olga, "Ravi", "writer");
  const wendy = await openAsColleague(olga, "Wendy", "writer");
  const entry = { collection: "articles", id: "storm" };
  const { revision } = await write(ravi, "Storm", entry.id);
  const ask = (revision: string) =>
    ravi.call("content.ask_review", { ...entry, languages: ["en"], revision });

  const first = await ask(revision);
  const request = { ...entry, revision: first.revision };
  await expect(wendy.call("content.withdraw_review", request)).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect((await wendy.call("content.open", entry)).state?.review).toMatchObject({
    by: "Ravi",
    isYours: false,
  });
  const withdrawn = await ravi.call("content.withdraw_review", request);
  expect(withdrawn.review).toBeNull();
  const second = await ask(withdrawn.revision);
  expect(
    await olga.call("content.withdraw_review", { ...entry, revision: second.revision }),
  ).toMatchObject({ review: null });
});

it("lays what went online beside what somebody has written since", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const entry = { collection: "articles", id: "storm" };
  const { revision } = await write(olga, "Storm", entry.id);
  const online = await olga.call("content.publish", { ...entry, languages: ["en"], revision });
  await olga.call("content.save_draft", {
    ...entry,
    language: "en",
    values: { title: "Storm over", section: "Sport" },
    seo: null,
    revision: online.revision,
  });
  const then = await olga.call("content.open_version", { ...entry, number: 1 });
  const now = await olga.call("content.open", entry);
  expect(then.languages[0]?.values).toMatchObject({ title: "Storm", section: "News" });
  expect(now.languages[0]?.values).toMatchObject({ title: "Storm over", section: "Sport" });
  await expect(olga.call("content.open_version", { ...entry, number: 2 })).rejects.toMatchObject({
    code: "not_found",
  });
});

it("doesn't let a helper publish, or see that there are articles", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { revision } = await write(olga, "Storm", "storm");
  const hana = await openAsColleague(olga, "Hana", "helper");
  await expect(
    hana.call("content.publish", {
      collection: "articles",
      id: "storm",
      languages: ["en"],
      revision,
    }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await expect(
    hana.call("records.open", { collection: "articles", id: "storm" }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  const { collections } = await hana.call("studio.open", {});
  expect(collections.map(({ name }) => name)).toEqual(["bookings"]);
  const { items } = await olga.call("content.list", articles);
  expect(items).toMatchObject([{ title: "Storm", published: [] }]);
});

it("identifies the missing French title before publishing either translation", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const storm = await write(olga, "Storm", "storm");
  const entry = { collection: "articles", id: "storm" };
  await expect(
    olga.call("content.publish", { ...entry, languages: ["en", "fr"], revision: storm.revision }),
  ).rejects.toMatchObject({
    code: "invalid",
    problems: [
      { field: "title", path: "title", language: "fr", message: expect.stringMatching(/\S/u) },
    ],
  });
  expect((await olga.call("content.open", entry)).state?.published).toEqual([]);
});

it("filters articles by publication status and missing language as drafts change", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const storm = await write(olga, "Storm", "storm");
  await write(olga, "Cricket", "cricket");
  const entry = { collection: "articles", id: "storm" };
  const live = await olga.call("content.publish", {
    ...entry,
    languages: ["en"],
    revision: storm.revision,
  });
  expect(live.published).toEqual([{ language: "en", page: "https://site.example/en/news/storm" }]);
  const save = (language: string, title: string, revision: string) =>
    olga.call("content.save_draft", { ...entry, language, values: { title }, seo: null, revision });
  // Nobody has published it in French, so visitors miss nothing there.
  const french = await save("fr", "Tempête", live.revision);
  expect(french.changed).toEqual([]);
  const changed = await save("en", "Storm over", french.revision);
  expect(changed.changed).toEqual(["en"]);
  await expect(
    olga.call("content.list", { ...articles, language: "fr", search: "tempête" }),
  ).resolves.toMatchObject({ items: [{ title: "Tempête" }] });
  const inFrench = await olga.call("content.list", { ...articles, language: "fr" });
  expect(inFrench.items.map(({ title }) => title)).toEqual(["Tempête", "Cricket"]);
  const missing = await olga.call("content.list", { ...articles, show: { missingIn: "fr" } });
  expect(missing.items.map(({ title }) => title)).toEqual(["Storm over"]);
  const inEnglish = await olga.call("content.list", { ...articles, show: { missingIn: "en" } });
  expect(inEnglish.items).toEqual([]);
  const shown = async (show: "draft" | "published" | "changed", search: string | null = null) => {
    const { items } = await olga.call("content.list", { ...articles, show, search });
    return items.map(({ title }) => title);
  };
  expect(await shown("changed")).toEqual(["Storm over"]);
  expect(await shown("draft")).toEqual(["Cricket"]);
  expect(await shown("published", "storm over")).toEqual(["Storm over"]);
  expect(await shown("published", "cricket")).toEqual([]);

  const back = await save("en", "Storm", changed.revision);
  expect(back.changed).toEqual([]);
});

it("frees an old address, and brings a deleted article back as a draft", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const entry = { collection: "articles", id: "storm" };
  const { revision } = await write(olga, "Storm", "storm");
  const live = await olga.call("content.publish", { ...entry, languages: ["en"], revision });
  const moved = await olga.call("content.save_draft", {
    ...entry,
    language: "en",
    values: { slug: "big-storm" },
    seo: null,
    revision: live.revision,
  });
  await olga.call("content.publish", { ...entry, languages: ["en"], revision: moved.revision });

  const other = await write(olga, "Another storm", "other");
  const named = await olga.call("content.save_draft", {
    collection: "articles",
    id: "other",
    language: "en",
    values: { slug: "storm" },
    seo: null,
    revision: other.revision,
  });
  const publishOther = () =>
    olga.call("content.publish", {
      collection: "articles",
      id: "other",
      languages: ["en"],
      revision: named.revision,
    });
  await expect(publishOther()).rejects.toMatchObject({
    code: "duplicate",
    message: expect.stringContaining('"Storm"'),
  });
  const { addresses } = await olga.call("content.open", entry);
  expect(addresses.map(({ slug, isCurrent }) => [slug, isCurrent])).toEqual([
    ["big-storm", true],
    ["storm", false],
  ]);
  const address = { ...entry, field: "slug", language: "en" };
  await expect(
    olga.call("content.free_address", { ...address, slug: "big-storm" }),
  ).rejects.toMatchObject({ code: "in_use" });
  await olga.call("content.free_address", { ...address, slug: "storm" });
  await publishOther();

  const { state } = await olga.call("content.open", entry);
  await olga.call("content.delete", { ...entry, revision: state?.revision ?? "" });
  const deleted = await olga.call("content.list_deleted", {
    collection: "articles",
    language: "en",
    cursor: null,
  });
  expect(deleted.items).toMatchObject([{ id: "storm", title: "Storm" }]);
  const back = await olga.call("content.bring_back", entry);
  expect(back).toMatchObject({ published: [], changed: [] });
});

it("explains a scheduled address conflict in the staff member's language", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const entry = { collection: "articles", id: "storm" };
  const { revision } = await olga.call("content.save_draft", {
    ...entry,
    language: "en",
    values: { title: "Storm", slug: "local-forecast" },
    seo: null,
    revision: null,
  });
  const at = Date.now() + 3_600_000;
  await olga.call("content.schedule", { ...entry, languages: ["en"], at, revision });
  const next = await olga.call("attention.list", {});
  expect(next.filter(({ section }) => section === "next")).toMatchObject([
    { title: "Storm", at, by: "Olga", opens: { place: "entry", ...entry } },
  ]);

  // Another article gets the same address before it's time.
  const other = { collection: "articles", id: "weather" };
  const weather = await write(olga, "Local forecast", other.id);
  await olga.call("content.publish", { ...other, languages: ["en"], revision: weather.revision });
  await advanceTo(at + 60_000);
  const after = await olga.call("attention.list", {});
  expect(after.filter(({ section }) => section === "next")).toEqual([]);
  // The same colleague with Studio in French. Nobody knew that when the job failed.
  const french = createStaffClient({ send: olga.send, language: () => "fr" });
  const inFrench = await french.call("attention.list", {});
  for (const [notices, guidance] of [
    [after, /choose|free/iu],
    [inFrench, /choisissez|libérez/iu],
  ] as const) {
    const problems = notices.filter(({ section }) => section === "problem");
    expect(problems).toMatchObject([{ title: "Storm", opens: { place: "entry", ...entry } }]);
    const detail = problems[0]?.detail;
    expect(detail).toContain("Local forecast");
    expect(detail).toContain("local-forecast");
    expect(detail).toMatch(guidance);
  }
});

it("puts online what somebody planned, and not what a writer changed since", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const wes = await openAsColleague(olga, "Wes", "writer");
  const entry = { collection: "articles", id: "storm" };
  const { revision } = await write(olga, "Storm on Friday", entry.id);
  const at = Date.now() + 3_600_000;
  const plan = { ...entry, languages: ["en"], at };
  const planned = await olga.call("content.schedule", { ...plan, revision });
  expect(planned.scheduled).toMatchObject({ by: "Olga", isOld: false });

  const change = async (title: string, before: string) =>
    wes.call("content.save_draft", {
      ...entry,
      language: "en",
      values: { title },
      seo: null,
      revision: before,
    });
  const changed = await change("The school is closed for good", planned.revision);
  expect(changed.scheduled).toMatchObject({ at, isOld: true });
  await wes.call("content.ask_review", { ...entry, languages: ["en"], revision: changed.revision });
  await advanceTo(at + 60_000);

  const { state, languages } = await olga.call("content.open", entry);
  expect(state).toMatchObject({
    scheduled: null,
    published: [{ language: "en" }],
    changed: ["en"],
    review: { kind: "asked", by: "Wes" },
  });
  expect(languages[0]?.values).toMatchObject({ title: "The school is closed for good" });
  const [version] = await olga.call("content.versions", entry);
  expect(version).toMatchObject({ title: "Storm on Friday", by: "Olga", wasPlanned: true });
});

it("ends the plan of a page that somebody takes off the website", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const entry = { collection: "articles", id: "storm" };
  const { revision } = await write(olga, "Storm", entry.id);
  const online = await olga.call("content.publish", { ...entry, languages: ["en"], revision });
  const at = Date.now() + 3_600_000;
  const plan = { ...entry, languages: ["en"], at, revision: online.revision };
  const scheduled = await olga.call("content.schedule", plan);
  const offline = await olga.call("content.unpublish", {
    ...entry,
    languages: ["en"],
    revision: scheduled.revision,
  });
  expect(offline).toMatchObject({ published: [], scheduled: null });
  await advanceTo(at + 60_000);
  expect((await olga.call("content.open", entry)).state?.published).toEqual([]);
});

it("takes an offer offline when its time is over, and brings it back as planned", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const entry = { collection: "articles", id: "offer" };
  const { revision } = await write(olga, "Two for one", entry.id);
  const live = await olga.call("content.publish", { ...entry, languages: ["en"], revision });
  const hour = 3_600_000;
  const now = Date.now();
  const first = await olga.call("content.take_offline_at", {
    ...entry,
    revision: live.revision,
    at: now + hour,
  });
  expect(first.offline).toEqual({ at: now + hour, by: "Olga" });
  // Another time replaces the first one, and publishing again changes neither.
  const later = await olga.call("content.take_offline_at", {
    ...entry,
    revision: first.revision,
    at: now + 2 * hour,
  });
  const plan = { languages: ["en"], at: now + 3 * hour, revision: later.revision };
  await olga.call("content.schedule", { ...entry, ...plan });

  const published = async () => {
    const { state } = await olga.call("content.open", entry);
    return state?.published.map(({ language }) => language);
  };
  await advanceTo(now + hour + 60_000);
  expect(await published()).toEqual(["en"]);
  await advanceTo(now + 2 * hour + 60_000);
  expect((await olga.call("content.open", entry)).state).toMatchObject({
    published: [],
    offline: null,
    scheduled: { at: plan.at },
    lastStep: { did: "over", by: null },
  });
  await advanceTo(now + 3 * hour + 60_000);
  expect(await published()).toEqual(["en"]);
});

it.each(["jobs.run_again", "jobs.dismiss"] as const)(
  "lets only publishers of the affected collection use %s when an entry stays online",
  async (action) => {
    await openSite({
      ...newspaper,
      timeZone: "UTC",
      roles: {
        news: { label: "News", can: ["articles.publish"] },
        front: { label: "Front page", can: ["home.publish", "articles.edit"] },
        technician: { label: "Technician", can: ["settings.edit"] },
      },
    });
    const hour = 3_600_000;
    const noon = new Date().setUTCHours(36, 0, 0, 0);
    await advanceTo(noon);
    const owner = await openAsOwner();
    const publisher = await openAsColleague(owner, "Wes", "news");
    const other = await openAsColleague(owner, "Ravi", "front");
    const technician = await openAsColleague(owner, "Edda", "technician");
    const entry = { collection: "articles", id: "offer" };
    const { revision } = await write(publisher, "Two for one", entry.id);
    await publisher.call("content.preview", { ...entry, language: "en" });
    const live = await publisher.call("content.publish", { ...entry, languages: ["en"], revision });
    await publisher.call("content.take_offline_at", {
      ...entry,
      revision: live.revision,
      at: noon + hour,
    });

    // Keep both the offer and the expired preview until the automatic retries run out.
    await rows(`CREATE TRIGGER keep_offer BEFORE UPDATE OF live ON pakshi_entries
      BEGIN SELECT RAISE(ABORT, 'Offer is locked'); END`);
    await rows(`CREATE TRIGGER keep_preview BEFORE DELETE ON pakshi_previews
      BEGIN SELECT RAISE(ABORT, 'Preview is locked'); END`);
    await advanceTo(noon + 17 * hour);
    await advanceTo(noon + 24 * hour);
    await rows("DROP TRIGGER keep_offer");
    await rows("DROP TRIGGER keep_preview");

    const failures = async (staff: Pick<Studio, "call">) =>
      (await staff.call("attention.list", {})).filter((item) => item.failedJobs);
    const french = createStaffClient({ send: publisher.send, language: () => "fr" });
    const problems = await failures(publisher);
    expect(problems).toMatchObject([{ title: "An entry didn't go offline as planned" }]);
    expect(await failures(french)).toMatchObject([
      { title: "Un contenu n'a pas été retiré du site comme prévu" },
    ]);
    expect(await failures(technician)).toMatchObject([{ title: "The nightly clean-up failed" }]);
    expect(await failures(other)).toEqual([]);
    const job = problems[0]?.failedJobs;
    assert.isDefined(job);
    for (const staff of [other, technician]) {
      await expect(staff.call(action, { ids: job.ids })).rejects.toMatchObject({
        code: "not_found",
      });
    }
    await publisher.call(action, { ids: job.ids });
    await settle();
    expect(await failures(publisher)).toEqual([]);
    const { state } = await publisher.call("content.open", entry);
    expect(state?.published).toHaveLength(action === "jobs.run_again" ? 0 : 1);
  },
);

it("hides an expired product from lists filtered by title and warns buyers with it in their cart", async () => {
  const shop = { deliverTo: ["GB"] as const, fields: {} };
  await openSite(
    siteOf({
      accounts: { join: "anyone", signInWith: ["email"], fields: {} },
      payments: { currencies: { GBP: "stripe" } },
      shop,
      collections: shopCollections(shop),
    }),
  );
  const olga = await openAsOwner("Olga");
  const jumper = { collection: "shop/products", id: "jumper" };
  const variant = { id: "small", options: [] };
  const { revision } = await olga.call("content.save_draft", {
    ...jumper,
    language: "en",
    values: { title: "Winter jumper", variants: [variant] },
    seo: null,
    revision: null,
  });
  await setPrices(olga, jumper.id, { small: 1800 });
  const online = await olga.call("content.publish", { ...jumper, languages: ["en"], revision });
  await olga.call("stock.count", {
    once: "first",
    changes: [{ product: jumper.id, variant: variant.id, revision: 0, from: 0, to: 5 }],
  });
  const ask = async (call: string, input: { readonly [name: string]: Json }) => {
    const answer = await askAsSite(call, { language: "en", ...input }, null, { guest: "kim" });
    return answer.json();
  };
  const list = () =>
    ask("data.list", {
      collection: jumper.collection,
      withPrivate: false,
      include: [],
      where: { title: { contains: "jumper" } },
      orderBy: [],
      limit: 10,
      cursor: null,
    });

  expect(await list()).toMatchObject({ ok: { items: [{ id: "jumper" }] } });
  const one = { variantId: variant.id, quantity: 1, note: null };
  expect(await ask("shop.cart.add", one)).toMatchObject({
    ok: { lines: [one], problems: [], total: { $money: [1800, "GBP"] } },
  });
  const at = Date.now() + 3_600_000;
  await olga.call("content.take_offline_at", { ...jumper, at, revision: online.revision });
  await advanceTo(at + 60_000);
  expect(await list()).toMatchObject({ ok: { items: [] } });
  expect(await ask("shop.cart.get", {})).toMatchObject({
    ok: {
      lines: [one],
      problems: [expect.stringContaining("Winter jumper")],
      total: { $money: [0, "GBP"] },
    },
  });
});

it("sorts an older article where it belongs once staff correct its date", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const publish = async (id: string) => {
    const { revision } = await write(olga, id, id);
    return olga.call("content.publish", {
      collection: "articles",
      id,
      languages: ["en"],
      revision,
    });
  };
  await publish("storm");
  const first = await publish("flood");
  const flood = { collection: "articles", id: "flood" };
  const at = Date.parse("2019-05-04T09:00:00Z");
  expect(
    await olga.call("content.set_published_at", { ...flood, at, revision: first.revision }),
  ).toMatchObject({
    publishedAt: at,
  });
  // French comes later, and all of it goes offline and online again. It stays an article of 2019.
  const french = { ...flood, language: "fr", values: { title: "Inondation" }, seo: null };
  const opened = await olga.call("content.open", flood);
  const saved = await olga.call("content.save_draft", {
    ...french,
    revision: opened.state?.revision ?? "",
  });
  const both = { ...flood, languages: ["en", "fr"] };
  const online = await olga.call("content.publish", { ...both, revision: saved.revision });
  const { revision } = await olga.call("content.unpublish", { ...both, revision: online.revision });
  const restored = await olga.call("content.publish", { ...both, revision });
  expect(restored).toMatchObject({
    publishedAt: at,
  });
  expect(online.publishedAt).toBe(at);
  const byDate = { ...articles, orderBy: [["publishedAt", "asc"]] } as const;
  const { items } = await olga.call("content.list", byDate);
  expect(items.map(({ id }) => id)).toEqual(["flood", "storm"]);
  await expect(
    olga.call("content.set_published_at", {
      ...flood,
      revision: restored.revision,
      at: Date.now() + 86_400_000,
    }),
  ).rejects.toThrow("still to come");
});

it("keeps a draft that a colleague goes on with, so that nothing they spoil is lost", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const wes = await openAsColleague(olga, "Wes", "writer");
  const entry = { collection: "articles", id: "storm" };
  const save = async (studio: Studio, title: string, revision: string) =>
    studio.call("content.save_draft", {
      ...entry,
      language: "en",
      values: { title },
      seo: null,
      revision,
    });
  const first = await write(olga, "Storm", entry.id);
  const good = await save(olga, "The storm of the century", first.revision);
  // Only the first of several changes in a row starts from what somebody else wrote.
  const spoiled = await save(wes, "asdf", good.revision);
  const again = await save(wes, "qwer", spoiled.revision);

  const versions = await olga.call("content.versions", entry);
  expect(versions).toMatchObject([
    { title: "The storm of the century", by: "Olga", isPublished: false },
  ]);
  const restored = { ...entry, number: versions[0]?.number ?? 0, revision: again.revision };
  const hana = await openAsColleague(olga, "Hana", "helper");
  await expect(
    hana.call("content.restore_version", { ...restored, language: "en" }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await olga.call("content.restore_version", restored);
  const { languages } = await olga.call("content.open", entry);
  expect(languages[0]?.values).toMatchObject({ title: "The storm of the century" });
});

it("keeps a replaced draft for 30 days, and every version that was online beside it", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  // Two colleagues can have one name.
  const [asha, other] = [
    await openAsColleague(olga, "Asha", "editor"),
    await openAsColleague(olga, "Asha", "editor", "asha2@site.example"),
  ];
  const entry = { collection: "articles", id: "storm" };
  const save = async (studio: Studio, title: string, revision: string) =>
    (
      await studio.call("content.save_draft", {
        ...entry,
        language: "en",
        values: { title },
        seo: null,
        revision,
      })
    ).revision;
  const first = await write(asha, "Six weeks of work", entry.id);
  const online = { ...entry, languages: ["en"], revision: first.revision };
  let { revision } = await olga.call("content.publish", online);
  revision = await save(asha, "Seven weeks of work", revision);
  const day = 86_400_000;
  await rows(`UPDATE pakshi_entries SET updated_at = ${Date.now() - 40 * day}`);
  for (let turn = 0; turn < 15; turn += 1) {
    revision = await save(other, `asdf ${turn}`, revision);
    revision = await save(asha, `qwer ${turn}`, revision);
  }
  const versions = async () =>
    (await olga.call("content.versions", entry)).map(({ title }) => title);
  // They took turns within five minutes, so only the text from before the first turn is worth it.
  const kept = ["Seven weeks of work", "Six weeks of work"];
  expect(await versions()).toEqual(kept);
  await advanceTo(Date.now() + 2 * day);
  expect(await versions()).toEqual(kept);
  await advanceTo(Date.now() + 32 * day);
  await olga.signIn("sign_in.start", {
    email: "olga@site.example",
    password: "correct horse battery",
  });
  expect(await versions()).toEqual(["Six weeks of work"]);
});

it("keeps what somebody wrote for a while each time that a colleague goes on", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const wes = await openAsColleague(olga, "Wes", "editor");
  const kim = await openAsColleague(olga, "Kim", "editor");
  const entry = { collection: "articles", id: "storm" };
  const start = Date.now();
  let { revision } = await write(olga, "Olga begins", entry.id);
  const saveAt = async (minute: number, studio: Studio, title: string) => {
    await advanceTo(start + minute * 60_000);
    const values = { language: "en", values: { title }, seo: null };
    ({ revision } = await studio.call("content.save_draft", { ...entry, ...values, revision }));
  };
  await saveAt(1, wes, "asdf");
  await saveAt(2, olga, "Olga writes on");
  await saveAt(3, kim, "Kim looks in");
  await saveAt(50, olga, "Olga's 45 minutes");
  await saveAt(58, wes, "qwer");
  const versions = await olga.call("content.versions", entry);
  expect(versions.map(({ title }) => title)).toEqual([
    "Olga's 45 minutes",
    "Kim looks in",
    "Olga begins",
  ]);
});

it("says which singles a site still needs, in each of its languages", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner();
  const prices = { collection: "fees", id: "fees" };
  const needed = () =>
    olga
      .call("attention.list", {})
      .then((all) => all.filter(({ section }) => section === "waiting"));
  const notice = { title: "Prices", opens: { place: "entry", ...prices } };
  expect(await needed()).toMatchObject([notice]);

  const save = (language: string, revision: string | null) =>
    olga.call("content.save_draft", {
      ...prices,
      language,
      values: { month: "£9", office: "Mill Lane" },
      seo: null,
      revision,
    });
  const english = await save("en", null);
  const shown = await olga.call("content.publish", {
    ...prices,
    languages: ["en"],
    revision: english.revision,
  });
  expect(await needed()).toMatchObject([{ ...notice, detail: expect.stringContaining("French") }]);
  const { revision } = await save("fr", shown.revision);
  await olga.call("content.publish", { ...prices, languages: ["fr"], revision });
  expect(await needed()).toEqual([]);
});

it("reads about what a list shows, and not the whole past of a newspaper", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner();
  await write(olga, "Not finished", "draft");
  const { revision } = await write(olga, "Taken back", "back");
  const back = { collection: "articles", id: "back", languages: ["en"] };
  const online = await olga.call("content.publish", { ...back, revision });
  await olga.call("content.unpublish", { ...back, revision: online.revision });
  // Somebody who still sees it online must not put it back by accident.
  await expect(
    olga.call("content.publish", { ...back, revision: online.revision }),
  ).rejects.toMatchObject({ code: "condition" });
  const many = "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)";
  await rows(`${many} INSERT INTO pakshi_entries
      (collection, id, draft, summary, revision, draft_revision, live, created_at, updated_at)
    SELECT 'articles', 'old' || i, '{}', '{"en":{}}', 'r', 'r', '{"en":["a","b"]}', i, i FROM n`);
  await rows(`${many} INSERT INTO content_articles (id, language, published_at)
    SELECT 'old' || i, 'en', i FROM n`);

  const list = async (show: "draft" | "published" | "changed" | "scheduled") => {
    const { items } = await olga.call("content.list", { ...articles, show });
    return items.map(({ id }) => id);
  };
  const { rowsRead } = await measureDatabaseWork(async () => {
    expect(await list("draft")).toEqual(["back", "draft"]);
    expect(await list("changed")).toEqual([]);
    expect(await list("scheduled")).toEqual([]);
    expect((await list("published"))[0]).toBe("old3000");
  });
  expect(rowsRead).toBeGreaterThan(0);
  expect(rowsRead).toBeLessThan(200);
});

it("lets a writer change what is online only as a draft", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { revision } = await write(olga, "Storm", "storm");
  const storm = { collection: "articles", id: "storm" };
  const online = await olga.call("content.publish", { ...storm, languages: ["en"], revision });
  const wes = await openAsColleague(olga, "Wes", "writer");
  const changed = await wes.call("content.save_draft", {
    ...storm,
    language: "en",
    values: { title: "Storm over" },
    seo: null,
    revision: online.revision,
  });
  expect(changed.published).toEqual(online.published);
  const notAllowed = { code: "not_allowed" };
  await expect(
    wes.call("content.publish", { ...storm, languages: ["en"], revision: changed.revision }),
  ).rejects.toMatchObject(notAllowed);
  await expect(
    wes.call("content.schedule", {
      ...storm,
      languages: ["en"],
      revision: changed.revision,
      at: Date.now() + 60_000,
    }),
  ).rejects.toMatchObject(notAllowed);
  await expect(
    wes.call("content.delete", { ...storm, revision: changed.revision }),
  ).rejects.toMatchObject(notAllowed);
  // Of many, only that one stays.
  await write(wes, "Draft", "draft");
  const list = { collection: "articles", language: "en", show: "all" };
  const everything = { search: null, where: {}, orderBy: [] };
  expect(
    await wes.callMany(
      "content.delete",
      { collection: "articles" },
      { list: { ...list, ...everything }, ids: ["storm", "draft"] },
      { id: crypto.randomUUID() },
    ),
  ).toMatchObject({ done: 1, refused: [{ id: "storm", name: "Storm over" }] });
  const page = await askAsSite(
    "data.get",
    {
      collection: "articles",
      by: { id: "storm" },
      language: "en",
      withPrivate: false,
      include: [],
    },
    null,
    { guest: "reader" },
  );
  expect(await page.json()).toMatchObject({ ok: { title: "Storm" } });
});

it("deletes nothing from a list by state when another article has come into it", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const languages = ["en"];
  const publish = async (title: string, id: string) => {
    const { revision } = await write(olga, title, id);
    return olga.call("content.publish", { collection: "articles", id, languages, revision });
  };
  await publish("Storm", "storm");
  const fair = await publish("Fair", "fair");
  const { revision } = await write(olga, "Not finished", "draft");
  const online = { ...articles, show: "published" } as const;
  const { total, seen } = await olga.call("content.list", { ...online, total: true });
  const everything = { list: online, total: total ?? 0, seen: seen ?? "", except: [] };

  // As many as before, and the one that came in isn't new.
  await olga.call("content.unpublish", {
    collection: "articles",
    id: "fair",
    languages,
    revision: fair.revision,
  });
  await olga.call("content.publish", { collection: "articles", id: "draft", languages, revision });
  await expect(
    olga.callMany("content.delete", { collection: "articles" }, everything, {
      id: crypto.randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "condition" });
  const now = await olga.call("content.list", { ...online, total: true });
  expect(now.items.map(({ id }) => id).toSorted()).toEqual(["draft", "storm"]);
});

async function openMill() {
  await openSite(
    siteOf({
      collections: {
        halls: {
          made: "content",
          fields: {
            name: { kind: "text" },
            address: { kind: "address" },
            contact: {
              kind: "group",
              fields: { person: { kind: "text" }, door: { kind: "text", private: true } },
            },
          },
        },
        events: {
          made: "content",
          label: "Events",
          fields: { title: { kind: "text" }, hallId: { kind: "reference", to: "halls" } },
        },
      },
    }),
  );
  const olga = await openAsOwner("Olga");
  const save = (collection: string, id: string, values: Readonly<Record<string, Json>>) =>
    olga.call("content.save_draft", {
      collection,
      id,
      language: "en",
      values,
      seo: null,
      revision: null,
    });
  const address = { line1: "1 Mill Lane", city: "Leeds", postcode: "LS1 1AA", country: "GB" };
  const { revision } = await save("halls", "mill", {
    name: "The Mill",
    address,
    contact: { person: "Bela", door: "4711" },
  });
  return { olga, save, revision };
}

it("finds a hall by town or contact name but hides the private door code from staff search", async () => {
  const { olga } = await openMill();
  const find = async (search: string) => {
    const { items } = await olga.call("content.list", {
      ...listing,
      collection: "halls",
      language: "en",
      show: "all",
      search,
    });
    return items.map(({ title }) => title);
  };
  expect(await find("leeds")).toEqual(["The Mill"]);
  expect(await find("bela")).toEqual(["The Mill"]);
  expect(await find("4711")).toEqual([]);
});

it("names a published event and counts the others that prevent deleting its hall", async () => {
  const { olga, save, revision } = await openMill();
  const publish = (collection: string, id: string, seen: string) =>
    olga.call("content.publish", { collection, id, languages: ["en"], revision: seen });
  const online = await publish("halls", "mill", revision);
  for (const [id, title] of [
    ["fair", "Spring fair"],
    ["ball", "Winter ball"],
  ] as const)
    await publish("events", id, (await save("events", id, { title, hallId: "mill" })).revision);
  await expect(
    olga.call("content.delete", { collection: "halls", id: "mill", revision: online.revision }),
  ).rejects.toMatchObject({
    code: "in_use",
    collection: "events",
    fields: ["hallId"],
    message: expect.stringMatching(/(?:Winter ball|Spring fair).*\b1\b.*Events/u),
  });
});
