import type { JobMessage } from "@repo/module/host";
import { assert, expect, it } from "vitest";

import { collection, openSite, signedInAs, siteOf } from "../site.ts";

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

it("publishes the scheduled English revision and keeps later work private in both languages", async () => {
  const { site, staff, save, live, read } = await newsroom();
  site.clock.now = Date.parse("2027-05-01T03:00:00Z");
  const pending = await save(live.revision, "fr", "Cours en préparation");
  const saved = await save(pending.revision, "en", "Summer classes");
  const english = { ...article, languages: ["en"] };
  const review = await staff("content.ask_review", { ...english, revision: saved.revision });
  expect(review.review).toMatchObject({
    kind: "asked",
    languages: ["en"],
    revision: saved.revision,
  });
  const at = Date.parse("2027-05-01T03:30:00Z");
  const plan = await staff("content.schedule", { ...english, revision: review.revision, at });
  expect(plan.scheduled).toMatchObject({
    at,
    timeZone: "Asia/Kolkata",
    revision: saved.revision,
    languages: ["en"],
  });
  const french = await save(plan.revision, "fr", "Cours");
  expect(french.scheduled?.isOld).toBe(false);
  const later = await save(french.revision, "en", "Unconfirmed");
  expect(later.scheduled?.isOld).toBe(true);
  const scheduled = await staff("content.planned", { ...article, revision: later.revision });
  expect(scheduled.languages).toMatchObject([
    { language: "en", values: { title: "Summer classes" }, seo: { title: "Summer classes" } },
  ]);
  expect(await read("en")).toMatchObject({ title: "Summer" });
  site.clock.now = at + 1000;
  await site.settle();
  expect(await read("en")).toMatchObject({
    title: "Summer classes",
    seo: { title: "Summer classes" },
  });
  expect(await read("fr")).toMatchObject({ title: "Été", seo: { title: "Été" } });
  const { state, languages } = await staff("content.open", article);
  expect(state).toMatchObject({
    scheduled: null,
    draftRevision: later.revision,
    rewritten: ["en", "fr"],
  });
  expect(languages).toMatchObject([
    { values: { title: "Unconfirmed" } },
    { values: { title: "Cours" } },
    { language: "hi" },
  ]);
  expect(await staff("content.versions", article)).toMatchObject([
    {
      revision: saved.revision,
      languages: ["en"],
      scheduled: { at, timeZone: "Asia/Kolkata" },
      by: "Asha",
      wasPlanned: true,
    },
    { languages: ["en", "fr"], scheduled: null },
  ]);
});

it("checks the language selection before expanding an untranslated page to all languages", async () => {
  const site = await openSite(
    siteOf(
      { home: collection("single", { title: { kind: "text" } }) },
      { languages: ["en", "fr"] },
    ),
  );
  const { staff } = site;
  const home = { collection: "home", id: "home" };
  const { revision } = await staff("content.save_draft", {
    ...home,
    language: "en",
    revision: null,
    values: { title: "Exhibit" },
    seo: null,
  });
  for (const languages of [[], ["xx"]])
    await expect(staff("content.publish", { ...home, revision, languages })).rejects.toMatchObject({
      code: "invalid",
    });
  const plan = await staff("content.schedule", {
    ...home,
    revision,
    languages: ["en"],
    at: site.clock.now + 60_000,
  });
  expect(plan.scheduled?.languages).toEqual(["en", "fr"]);
});

it("requires another decision after a colleague changes the draft under review", async () => {
  const { site, staff, save, live, read } = await newsroom();
  const request = { ...article, languages: ["en"] };
  const asked = await staff("content.ask_review", { ...request, revision: live.revision });
  const edited = await save(asked.revision, "en", "New dates");
  const stale = { ...article, revision: asked.revision };
  const publish = { ...stale, languages: ["en"] };
  expect(edited.review).toMatchObject({ revision: live.draftRevision });
  const conflict = { code: "condition", says: { key: "data.staff.draft.changed" } };
  await expect(staff("content.left_out", publish)).rejects.toMatchObject(conflict);
  await expect(staff("content.send_back", { ...stale, note: "Wrong date" })).rejects.toMatchObject(
    conflict,
  );
  await expect(staff("content.withdraw_review", stale)).rejects.toMatchObject(conflict);
  await expect(staff("content.publish", publish)).rejects.toMatchObject(conflict);
  await expect(
    staff("content.schedule", { ...publish, at: site.clock.now + 60_000 }),
  ).rejects.toMatchObject(conflict);
  await expect(staff("content.restore_version", { ...stale, number: 1 })).rejects.toMatchObject(
    conflict,
  );
  expect(await read("en")).toMatchObject({ title: "Summer" });
  const answer = await staff("content.send_back", {
    ...article,
    revision: edited.revision,
    note: "Check the dates",
  });
  expect(answer.review).toMatchObject({ kind: "sent_back", revision: edited.draftRevision });
  await expect(
    staff("content.withdraw_review", { ...article, revision: answer.revision }),
  ).rejects.toMatchObject({
    code: "condition",
    says: { key: "data.staff.review.over" },
  });
});

it("refuses stale cancellations and withdrawals after a publisher replaces a plan", async () => {
  const { site, staff, live, save } = await newsroom();
  const publish = { ...article, languages: ["en"], at: site.clock.now + 60_000 };
  const original = await staff("content.schedule", { ...publish, revision: live.revision });
  const edited = await save(original.revision, "en", "New dates");
  const replacement = await staff("content.schedule", { ...publish, revision: edited.revision });
  const stale = { ...article, revision: original.revision };
  await expect(staff("content.unschedule", stale)).rejects.toMatchObject({ code: "condition" });
  await expect(staff("content.unpublish", { ...stale, languages: ["en"] })).rejects.toMatchObject({
    code: "condition",
  });
  const opened = await staff("content.open", article);
  expect(opened.state?.scheduled?.revision).toBe(edited.draftRevision);
  const cancelled = await staff("content.unschedule", {
    ...article,
    revision: replacement.revision,
  });
  expect(cancelled.scheduled).toBeNull();
  await expect(
    staff("content.planned", { ...article, revision: cancelled.revision }),
  ).rejects.toMatchObject({ code: "condition" });
});

it("keeps a scheduled link on the same imported article after its old slug is reused", async () => {
  const site = await openSite(
    siteOf({
      articles: collection(
        "content",
        { title: { kind: "text" }, slug: { kind: "slug", from: "title" } },
        { path: "/news/$slug" },
      ),
      home: collection("single", { more: { kind: "link" } }),
    }),
  );
  const { staff, importing } = site;
  const run = crypto.randomUUID();
  const { collection: name, id } = article;
  const published = { languages: ["en"], publishedAt: null, id };
  const source = {
    language: "en",
    values: { title: "Summer" },
    seo: { title: null, description: null },
    oldPaths: ["/breaking.html"],
  };
  await importing("import.save", {
    collection: name,
    run,
    entries: [{ source: "news", entry: { id, languages: [source] } }],
  });
  const home = { collection: "home", id: "home" };
  const saved = await staff("content.save_draft", {
    ...home,
    language: "en",
    values: { more: "/news/summer?from=front#dates" },
    seo: null,
    revision: null,
  });
  await importing("import.publish", { collection: name, run, entries: [published] });
  const oldLink = () => site.call("data.find_moved", { path: "/breaking.html" }, visitor);
  expect(await oldLink()).toBe("/news/summer");
  const at = site.clock.now + 60_000;
  await staff("content.schedule", { ...home, revision: saved.revision, languages: ["en"], at });
  const { state } = await staff("content.open", article);
  const moved = await staff("content.save_draft", {
    ...article,
    language: "en",
    values: { slug: "school" },
    seo: null,
    revision: state?.revision ?? null,
  });
  expect(await oldLink()).toBe("/news/summer");
  await staff("content.publish", { ...article, revision: moved.revision, languages: ["en"] });
  expect(await oldLink()).toBe("/news/school");
  expect(await site.call("data.find_moved", { path: "/news/summer?ref=mail" }, visitor)).toBe(
    "/news/school?ref=mail",
  );
  await staff("content.free_address", {
    ...article,
    field: "slug",
    slug: "summer",
    language: null,
  });
  const other = { collection: name, id: "other" };
  const replacement = await staff("content.save_draft", {
    ...other,
    language: "en",
    values: { title: "Summer" },
    seo: null,
    revision: null,
  });
  await staff("content.publish", { ...other, revision: replacement.revision, languages: ["en"] });
  expect(await site.get(name, { slug: "summer" }, {}, visitor)).toMatchObject({ id: "other" });
  site.clock.now = at;
  await site.settle();
  expect((await staff("content.open", home)).state?.changed).toEqual([]);
  expect(await site.get("home", "home", {}, visitor)).toMatchObject({
    more: { $path: "/news/school?from=front#dates" },
  });
});

it("keeps only the outstanding translations in a plan after a partial publication", async () => {
  const { site, staff, save, live, read } = await newsroom();
  const changed = await save(live.revision, "en", "Summer classes");
  const at = site.clock.now + 60_000;
  const scheduled = await staff("content.schedule", {
    ...article,
    languages: ["en", "fr"],
    revision: changed.revision,
    at,
  });
  const french = await save(scheduled.revision, "fr", "Cours d'été");
  const online = await staff("content.publish", {
    ...article,
    languages: ["fr"],
    revision: french.revision,
  });
  expect(online.scheduled).toMatchObject({ languages: ["en"], isOld: false });
  expect(await read("en")).toMatchObject({ title: "Summer" });
  site.clock.now = at;
  await site.settle();
  expect(await read("en")).toMatchObject({ title: "Summer classes" });
  expect(await read("fr")).toMatchObject({ title: "Cours d'été" });
});

it("reports a site refusal even if the draft is saved during the scheduled check", async () => {
  const definition = siteOf({ articles: collection("content", { title: { kind: "text" } }) });
  const retries: JobMessage[] = [];
  let autosave: (() => Promise<void>) | undefined;
  const at = Date.parse("2027-01-01T00:01:00Z");
  const site = await openSite(
    { ...definition, handlers: { ...definition.handlers, checks: ["articles"] } },
    undefined,
    [],
    {
      site: {
        send: async () => {
          if (site.clock.now < at) return Response.json({ ok: [null] });
          await autosave?.();
          return Response.json({ ok: [{ refused: "Registration closed" }] });
        },
      },
      onFailedJob: (message) => retries.push(message),
    },
  );
  const save = (revision: string | null, title: string) =>
    site.staff("content.save_draft", {
      ...article,
      revision,
      language: "en",
      values: { title },
      seo: null,
    });
  const draft = await save(null, "Summer classes");
  const scheduled = await site.staff("content.schedule", {
    ...article,
    revision: draft.revision,
    languages: ["en"],
    at,
  });
  autosave = async () => {
    await save(scheduled.revision, "New dates");
    autosave = undefined;
  };
  site.clock.now = at;
  await site.settle();
  site.queue.push(...retries);
  await site.settle();
  const { state, languages } = await site.staff("content.open", article);
  expect(state).toMatchObject({
    scheduled: null,
    problem: expect.stringContaining("Registration closed"),
    published: [],
  });
  expect(languages[0]?.values).toMatchObject({ title: "New dates" });
});

it("tells a finished translation from one that lacks something, and finds corrections nobody published", async () => {
  const { staff, save, live } = await newsroom();
  const write = async (id: string, language: string, title: string, revision: string | null) =>
    staff("content.save_draft", {
      collection: "articles",
      id,
      language,
      revision,
      values: { title, section: "News" },
      seo: null,
    });
  await save(live.revision, "fr", "Vacances");
  const autumn = await write("autumn", "en", "Autumn", null);
  const input = { collection: "articles", id: "autumn", languages: ["en"] };
  await staff("content.publish", { ...input, revision: autumn.revision });

  const inFrench = () => staff("content.translations", { language: "fr" });
  expect(await inFrench()).toMatchObject([
    {
      collection: "articles",
      changed: { total: 1, items: [{ id: "summer" }] },
      missing: { total: 1, items: [{ id: "autumn", title: "Autumn", unfinished: 1 }] },
    },
  ]);
  const { state } = await staff("content.open", { collection: "articles", id: "autumn" });
  await write("autumn", "fr", "Automne", state?.revision ?? null);
  expect(await inFrench()).toMatchObject([
    { missing: { items: [{ id: "autumn", title: "Automne", unfinished: 0 }] } },
  ]);
  // English says nothing new, so its translator has nothing to do.
  expect(await staff("content.translations", { language: "en" })).toEqual([]);
});

it("puts what somebody asks about before other work that visitors don't see", async () => {
  const { staff, save, live } = await newsroom();
  const changed = await save(live.revision, "en", "Holidays");
  await staff("content.ask_review", { ...article, languages: ["en"], revision: changed.revision });
  const draft = { collection: "articles", id: "winter", language: "en", seo: null };
  await staff("content.save_draft", { ...draft, revision: null, values: { title: "Winter" } });
  const { lists, waiting } = await staff("content.overview", {});
  expect(lists).toEqual([
    { collection: "articles", online: 1, drafts: 1, changed: 1, review: 1, scheduled: 0 },
  ]);
  expect(waiting.map(({ title }) => title)).toEqual(["Holidays", "Winter"]);
});

it("restores one language, and keeps what its writer had there a minute ago", async () => {
  const { staff, save, live } = await newsroom();
  const english = await save(live.revision, "en", "Holidays", "Travel");
  const first = await save(english.revision, "fr", "Vacances");
  const french = await save(first.revision, "fr", "Quarante minutes de travail");
  const input = { ...article, number: 1, language: "fr", revision: french.revision };

  const restored = await staff("content.restore_version", input);
  expect((await staff("content.open", article)).languages).toMatchObject([
    { values: { title: "Holidays", section: "Travel" }, seo: { title: "Holidays" } },
    { values: { title: "Été", section: "Travel" }, seo: { title: "Été" } },
    { values: { title: null } },
  ]);
  const [kept] = await staff("content.versions", article);
  expect(kept).toMatchObject({ isPublished: false });
  const { languages } = await staff("content.open_version", {
    ...article,
    number: kept?.number ?? 0,
  });
  expect(languages[1]?.values).toMatchObject({ title: "Quarante minutes de travail" });

  await expect(staff("content.restore_version", input)).rejects.toMatchObject({
    code: "condition",
  });
  await expect(
    staff("content.restore_version", { ...input, revision: restored.revision, language: "de" }),
  ).rejects.toMatchObject({ code: "invalid" });
});

const editor = (name: string) =>
  ({
    staff: {
      id: name,
      name,
      email: `${name}@example.org`,
      permissions: ["articles.read", "articles.edit"],
      hasAuthenticator: false,
      passedSecondStep: false,
      language: "en",
    },
  }) as const;

it("keeps both editors' words through two quick field restores without publishing", async () => {
  const { staff, save, live, read } = await newsroom();
  const first = await save(live.revision, "fr", "Vacances", "Travel");
  const french = { ...article, language: "fr", seo: null };
  const colleague = await staff(
    "content.save_draft",
    { ...french, revision: first.revision, values: { title: "Vacances scolaires" } },
    editor("Anaïs"),
  );
  const putBack = (revision: string, title: string) =>
    staff("content.save_draft", { ...french, revision, values: { title }, isRestore: true });
  await expect(putBack(first.revision, "Été")).rejects.toMatchObject({ code: "condition" });
  const current = await staff("content.open", article);
  expect(current.state?.revision).toBe(colleague.revision);
  const restored = await putBack(colleague.revision, "Été");
  const again = await putBack(restored.revision, "Vacances");

  const versions = await staff("content.versions", article);
  expect(versions).toMatchObject([
    { revision: restored.draftRevision, by: "Asha" },
    { revision: colleague.draftRevision, by: "Anaïs" },
    { revision: first.draftRevision, by: "Asha" },
    { isPublished: true },
  ]);
  const frenchTitle = async (number: number) => {
    const { languages } = await staff("content.open_version", { ...article, number });
    return languages[1]?.values["title"];
  };
  expect(await frenchTitle(2)).toBe("Vacances");
  expect(await frenchTitle(4)).toBe("Été");
  const title = await frenchTitle(3);
  assert(title === "Vacances scolaires");
  await putBack(again.revision, title);
  expect((await staff("content.open", article)).languages[1]?.values).toMatchObject({
    title: "Vacances scolaires",
    section: "Travel",
  });
  expect(await staff("content.versions", article)).toEqual(versions);
  expect(await read("en")).toMatchObject({ title: "Summer", section: "News" });
  expect(await read("fr")).toMatchObject({ title: "Été", section: "News" });
});

it("keeps the newest 50 drafts displaced by Put back for 30 days alongside published versions", async () => {
  const { site, staff, save, live } = await newsroom();
  let { revision } = live;
  for (let issue = 1; issue <= 51; issue++) {
    const draft = await save(revision, "en", `Issue ${issue}`);
    ({ revision } = await staff("content.save_draft", {
      ...article,
      revision: draft.revision,
      language: "en",
      values: { title: "Summer" },
      seo: null,
      isRestore: true,
    }));
  }
  const versions = await staff("content.versions", article);
  expect(versions).toHaveLength(51);
  expect(versions[0]?.title).toBe("Issue 51");
  expect(versions[49]?.title).toBe("Issue 2");
  expect(versions[50]).toMatchObject({ title: "Summer", isPublished: true });
  site.clock.now += 31 * 86_400_000;
  await site.runJob("data.tidy", {});
  expect(await staff("content.versions", article)).toMatchObject([
    { title: "Summer", isPublished: true },
  ]);
});

it("keeps the winning draft when two editors save the same revision at once", async () => {
  const { staff, live, read } = await newsroom();
  const edit = (name: string, title: string) =>
    staff(
      "content.save_draft",
      {
        ...article,
        language: "en",
        revision: live.revision,
        values: { title },
        seo: null,
      },
      editor(name),
    );
  const [maya, lee] = await Promise.allSettled([
    edit("Maya", "Summer sale"),
    edit("Lee", "Summer classes"),
  ]);
  const [winner, conflict] = maya.status === "fulfilled" ? [maya, lee] : [lee, maya];
  expect(conflict).toMatchObject({ status: "rejected", reason: { code: "condition" } });
  if (winner.status === "rejected") throw winner.reason;
  const title = winner === maya ? "Summer sale" : "Summer classes";
  const draft = await staff("content.open", article);
  expect(draft.state).toMatchObject({
    revision: winner.value.revision,
    updatedBy: winner === maya ? "Maya" : "Lee",
  });
  expect(draft.languages[0]?.values).toMatchObject({ title });
  expect(await read("en")).toMatchObject({ title: "Summer" });
  await staff("content.publish", {
    ...article,
    revision: winner.value.revision,
    languages: ["en"],
  });
  expect(await read("en")).toMatchObject({ title });
  expect(await read("fr")).toMatchObject({ title: "Été" });
});

it("lets the requester or a publisher withdraw a review while another editor cannot", async () => {
  const { staff, live } = await newsroom();
  const maya = editor("Maya");
  const lee = editor("Lee");
  const request = (revision: string) =>
    staff("content.ask_review", { ...article, languages: ["en"], revision }, maya);
  const first = await request(live.revision);
  const withdrawal = { ...article, revision: first.revision };
  await expect(staff("content.withdraw_review", withdrawal, lee)).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect((await staff("content.open", article, lee)).state?.review).toMatchObject({
    isYours: false,
    by: "Maya",
  });
  const withdrawn = await staff("content.withdraw_review", withdrawal, maya);
  expect(withdrawn.review).toBeNull();
  const again = await request(withdrawn.revision);
  const closed = await staff("content.withdraw_review", { ...article, revision: again.revision });
  expect(closed.review).toBeNull();
});

it("keeps a newer edit private if it arrives during a publisher's site check", async () => {
  const definition = siteOf({ articles: collection("content", { title: { kind: "text" } }) });
  let autosave: (() => Promise<void>) | undefined;
  const site = await openSite(
    { ...definition, handlers: { ...definition.handlers, checks: ["articles"] } },
    undefined,
    [],
    {
      site: {
        send: async () => {
          await autosave?.();
          return Response.json({ ok: [null] });
        },
      },
    },
  );
  const save = (revision: string | null, title: string) =>
    site.staff(
      "content.save_draft",
      {
        ...article,
        revision,
        language: "en",
        values: { title },
        seo: null,
      },
      editor("Maya"),
    );
  const publish = (revision: string) =>
    site.staff("content.publish", { ...article, languages: ["en"], revision });
  const original = await save(null, "Summer");
  const live = await publish(original.revision);
  const reviewed = await save(live.revision, "Summer classes");
  autosave = async () => {
    await save(reviewed.revision, "New dates");
  };
  await expect(publish(reviewed.revision)).rejects.toMatchObject({ code: "condition" });
  const draft = await site.staff("content.open", article);
  expect(draft.languages[0]?.values).toMatchObject({ title: "New dates" });
  expect(await site.get("articles", article.id, {}, visitor)).toMatchObject({ title: "Summer" });
  expect(await site.staff("content.versions", article)).toMatchObject([
    { title: "Summer", isPublished: true },
  ]);
});

it("offers actions for the published translation even when its draft no longer qualifies", async () => {
  const definition = siteOf({
    articles: collection("content", { title: { kind: "text", translated: true } }),
  });
  const { staff } = await openSite({
    ...definition,
    languages: ["en", "fr", "hi"],
    handlers: {
      ...definition.handlers,
      actions: [
        {
          collection: "articles",
          name: "feature",
          label: "Feature",
          needs: "articles.publish",
          when: { title: "Summer" },
          input: {},
        },
      ],
    },
  });
  const save = (revision: string | null, language: string, title: string) =>
    staff("content.save_draft", { ...article, language, revision, values: { title }, seo: null });
  const en = await save(null, "en", "Summer");
  const fr = await save(en.revision, "fr", "Autumn");
  const live = await staff("content.publish", {
    ...article,
    languages: ["en", "fr"],
    revision: fr.revision,
  });
  const draft = await save(live.revision, "en", "Winter");
  const input = { ...article, revision: draft.revision };
  expect((await staff("content.online", input)).languages).toMatchObject([
    { language: "en", actions: ["feature"], values: { title: "Summer" } },
    { language: "fr", actions: [], values: { title: "Autumn" } },
  ]);
  const limited = await staff("content.online", input, editor("Maya"));
  expect(limited.languages[0]?.actions).toEqual([]);
  await expect(
    staff("content.run_action", {
      ...article,
      revision: live.revision,
      language: "en",
      input: {},
      action: "feature",
    }),
  ).rejects.toMatchObject({ code: "condition" });
});
