import type { CollectionDefinition } from "@repo/definition";
import { assert, expect, it } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

const languages = ["en", "fr"] as const;
const visitor = signedInAs(null);
const words = { kind: "text", translated: true } as const;

async function prepareCourse(courses: CollectionDefinition, values: Row) {
  const site = await openSite(siteOf({ courses }, { languages }));
  const { id } = await site.call(
    "drafts.save",
    { collection: "courses", by: null, language: "en", withPrivate: false, values },
    { staff: null },
  );
  assert(typeof id === "string");
  const page = { collection: "courses", id };
  const draft = () => site.staff("content.open", page);
  const { state } = await draft();
  assert.isNotNull(state);
  let { revision } = state;
  return {
    draft,
    edit: async (language: string, values: Row) => {
      ({ revision } = await site.staff("content.save_draft", {
        ...page,
        language,
        values,
        revision,
        seo: null,
      }));
    },
    publish: async () => {
      ({ revision } = await site.staff("content.publish", { ...page, languages, revision }));
    },
    online: (language: string) => site.get("courses", id, { language }, visitor),
    matching: async (language: string, where: Row) =>
      (await site.list("courses", { language, where }, visitor)).items,
  };
}

it("matches a translated prefix at the start of the title only", async () => {
  const courses = collection(
    "content",
    { title: words, notice: { kind: "text", optional: true } },
    { showIf: { notice: { title: { startsWith: "ecole" } } } },
  );
  const course = await prepareCourse(courses, { title: "Pottery at École Nord", notice: "July" });
  await course.edit("fr", { title: "École de poterie" });
  await course.publish();

  expect(await course.matching("fr", { notice: "July" })).toMatchObject([{ notice: "July" }]);
  expect(await course.matching("en", { notice: "July" })).toEqual([]);
  expect(await course.online("en")).toMatchObject({ notice: null });
});

it("restores reordered booking sections and their translations when staff show the dates again", async () => {
  const booking = {
    button: { kind: "group", fields: { label: words, note: { ...words, optional: true } } },
  } as const;
  const courses = collection(
    "content",
    {
      open: { kind: "boolean" },
      days: { kind: "select", many: true, optional: true, options: ["Sat", "Sun"] },
      sections: { kind: "blocks", optional: true, types: { booking } },
      waitlist: { kind: "text", optional: true },
    },
    {
      showIf: { days: { open: true }, sections: { days: { not: null } }, waitlist: { days: null } },
    },
  );
  const glaze = { id: "glaze", type: "booking" };
  const wheel = { id: "wheel", type: "booking" };
  const button = { label: "Book now", note: "Bring an apron" };
  const course = await prepareCourse(courses, {
    open: true,
    days: ["Sat"],
    waitlist: "Join",
    sections: [
      { ...glaze, button },
      { ...wheel, button },
    ],
  });
  const frenchGlaze = {
    ...glaze,
    button: { label: "Réserver un atelier", note: "Tablier fourni" },
  };
  const frenchWheel = { ...wheel, button: { label: "Réserver un tour", note: "Tablier fourni" } };
  await course.edit("fr", { sections: [frenchGlaze, frenchWheel] });
  await course.publish();
  expect(await course.online("fr")).toMatchObject({
    sections: [frenchGlaze, frenchWheel],
    waitlist: null,
  });
  expect(await course.matching("fr", { waitlist: "Join" })).toEqual([]);

  await course.edit("fr", { open: false, sections: [{ ...wheel, button: { note: null } }, glaze] });
  await course.publish();
  expect(await course.matching("fr", { waitlist: "Join" })).toMatchObject([
    { days: null, sections: [], waitlist: "Join" },
  ]);
  expect(await course.matching("fr", { days: { has: "Sat" } })).toEqual([]);
  const moved = [{ ...wheel, button: { label: "Réserver un tour", note: null } }, frenchGlaze];
  const draft = await course.draft();
  expect(draft.languages.find((one) => one.language === "fr")?.values).toMatchObject({
    days: ["Sat"],
    sections: moved,
  });

  await course.edit("en", { open: true });
  await course.publish();
  expect(await course.matching("fr", { days: { has: "Sat" } })).toMatchObject([
    { days: ["Sat"], sections: moved, waitlist: null },
  ]);
  expect(await course.online("en")).toMatchObject({
    sections: [
      { ...wheel, button },
      { ...glaze, button },
    ],
  });
});

async function publishClubCourse(extraFields = 0) {
  const clubs = collection("records", { name: { kind: "text" } });
  const notes = Object.fromEntries(
    Array.from({ length: extraFields }, (_, i) => [
      `note${i}`,
      { kind: "text", optional: true } as const,
    ]),
  );
  const courses = collection(
    "content",
    {
      ...notes,
      clubIds: { kind: "reference", to: "clubs", many: true, optional: true, whenDeleted: "clear" },
      booking: { kind: "text", optional: true },
      waitlist: { kind: "text", optional: true },
    },
    { showIf: { booking: { clubIds: { not: null } }, waitlist: { clubIds: null } } },
  );
  const site = await openSite(siteOf({ clubs, courses }));
  const { id } = await site.create("clubs", { name: "Pottery" });
  const page = { collection: "courses", id: "weekends" };
  const draft = await site.staff("content.save_draft", {
    ...page,
    language: "en",
    seo: null,
    revision: null,
    values: { clubIds: [id], booking: "Book now", waitlist: "Join" },
  });
  const live = await site.staff("content.publish", {
    ...page,
    languages: ["en"],
    revision: draft.revision,
  });
  const waiting = async () =>
    (await site.list("courses", { where: { waitlist: "Join" } }, visitor)).items;
  return { site, page, id, live, waiting };
}

it("shows the waitlist to visitors as soon as staff remove the last linked club", async () => {
  const { site, page, id, live, waiting } = await publishClubCourse();
  expect(await waiting()).toEqual([]);

  await site.staff("content.put_into", {
    ...page,
    revision: live.revision,
    field: "clubIds",
    target: id,
    isIn: false,
  });
  expect(await waiting()).toMatchObject([{ id: page.id, clubIds: null, waitlist: "Join" }]);
});

it.each([0, 100])(
  "shows the waitlist after staff delete the last club and republish a course with %i other fields",
  async (extraFields) => {
    const { site, page, id, live, waiting } = await publishClubCourse(extraFields);
    const online = () => site.get("courses", page.id, {}, visitor);
    expect(await online()).toMatchObject({ clubIds: [id], booking: "Book now", waitlist: null });
    const draft = await site.staff("content.save_draft", {
      ...page,
      language: "en",
      seo: null,
      revision: live.revision,
      values: { waitlist: "Join July" },
    });

    await site.staff("records.delete", { collection: "clubs", id, forever: false });
    expect(await online()).toMatchObject({ clubIds: null, booking: null, waitlist: "Join" });
    expect(await waiting()).toMatchObject([{ id: page.id }]);

    await site.staff("content.publish", { ...page, languages: ["en"], revision: draft.revision });
    expect(await online()).toMatchObject({ clubIds: null, booking: null, waitlist: "Join July" });
    const { items } = await site.list("courses", { where: { clubIds: null } }, visitor);
    expect(items).toMatchObject([{ id: page.id, waitlist: "Join July" }]);
  },
);

it("keeps a club change in the draft while a course is scheduled", async () => {
  const { site, page, id, live, waiting } = await publishClubCourse();
  const at = site.clock.now + 60_000;
  const scheduled = await site.staff("content.schedule", {
    ...page,
    revision: live.revision,
    languages: ["en"],
    at,
  });
  const edited = await site.staff("content.put_into", {
    ...page,
    revision: scheduled.revision,
    field: "clubIds",
    target: id,
    isIn: false,
  });
  expect(edited.scheduled).toMatchObject({ at, isOld: true });
  expect(await waiting()).toEqual([]);
  expect((await site.staff("content.open", page)).languages[0]?.values).toMatchObject({
    clubIds: null,
  });
});

it("keeps the last club if clearing it would reveal a retired waitlist block", async () => {
  const courses = (legacy: boolean) =>
    siteOf({
      clubs: collection("records", { name: text }),
      courses: collection(
        "content",
        {
          clubIds: {
            kind: "reference",
            to: "clubs",
            many: true,
            optional: true,
            whenDeleted: "clear",
          },
          waitlist: {
            kind: "blocks",
            optional: true,
            types: {
              note: { message: text },
              ...(legacy && { form: { message: text } }),
            },
          },
        },
        { showIf: { waitlist: { clubIds: null } } },
      ),
    });
  const site = await openSite(courses(true));
  const club = await site.create("clubs", { name: "Pottery" });
  const page = { collection: "courses", id: "weekends" };
  const waitlist = [{ id: "join", type: "form", message: "Join" }];
  const draft = await site.staff("content.save_draft", {
    ...page,
    language: "en",
    seo: null,
    revision: null,
    values: { clubIds: [club.id], waitlist },
  });
  await site.staff("content.publish", { ...page, revision: draft.revision, languages: ["en"] });
  await site.release(courses(false));
  await expect(site.delete("clubs", club.id)).rejects.toMatchObject({
    code: "invalid",
    collection: "courses",
    problems: [{ path: "waitlist.1" }],
  });
  expect(await site.get("clubs", club.id)).toEqual(club);
  expect(await site.get("courses", page.id, {}, visitor)).toMatchObject({
    clubIds: [club.id],
    waitlist: [],
  });
  await site.release(courses(true));
  await site.delete("clubs", club.id);
  expect(await site.get("courses", page.id, {}, visitor)).toMatchObject({
    clubIds: null,
    waitlist,
  });
});
