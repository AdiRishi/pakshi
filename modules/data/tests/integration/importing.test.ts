import { ask } from "@repo/module/runtime";
import { expect, it } from "vitest";

import { records, type Row } from "../../src/contract/index.ts";
import { collection, openSite, signedInAs, siteOf, text } from "../site.ts";

const row = (id: string, values: Row) => ({
  entry: {
    id,
    languages: [{ language: "en", values, seo: { title: null, description: null }, oldPaths: [] }],
  },
  source: JSON.stringify(values),
});

const visitor = signedInAs(null);

it("updates only untouched classes after the school renames a field", async () => {
  const room = { kind: "text", optional: true } as const;
  const site = await openSite(siteOf({ classes: collection("records", { name: text, room }) }));
  const classes = { collection: "classes" };
  const wheel = { ...classes, id: "wheel" };
  expect(
    await site.importing("import.save", {
      ...classes,
      run: crypto.randomUUID(),
      entries: [
        row("wheel", { name: "Throwing", room: "East" }),
        row("glaze", { name: "Glazing", room: "West" }),
        row("kiln", { name: "Firing", room: "North" }),
      ],
    }),
  ).toEqual([null, null, null]);

  const { record } = await site.staff("records.open", wheel);
  await site.staff("records.change", { ...wheel, version: record.version, values: { room: null } });
  await site.staff("records.delete", { ...classes, id: "kiln", forever: true });
  await site.release(
    siteOf({
      classes: collection("records", { name: text, studio: { ...room, renamedFrom: "room" } }),
    }),
  );

  const { entries } = await site.importing("import.open", classes);
  const outcomes = await site.importing("import.save", {
    ...classes,
    run: crypto.randomUUID(),
    entries: [
      row("wheel", { name: "Wheel throwing", studio: "North" }),
      row("glaze", { name: "Glazing", studio: "East" }),
      row("kiln", { name: "Kiln firing", studio: "West" }),
    ],
  });
  expect(await site.get("classes", "wheel")).toMatchObject({ name: "Throwing", studio: null });
  expect(await site.get("classes", "glaze")).toMatchObject({ name: "Glazing", studio: "East" });
  expect(await site.get("classes", "kiln")).toBeNull();
  expect(outcomes).toMatchObject([{ isStaffs: true }, null, { isStaffs: true }]);
  expect(Object.fromEntries(entries.map(({ id, isStaffs }) => [id, isStaffs]))).toEqual({
    wheel: true,
    glaze: false,
    kiln: true,
  });
});

it("keeps edited and rejected reviews out of a pending import publication", async () => {
  const site = await openSite(
    siteOf({
      reviews: collection(
        "records",
        {
          words: text,
          email: { kind: "text", private: true },
        },
        { moderated: true },
      ),
    }),
  );
  const review = { collection: "reviews", id: "spring" };
  const run = crypto.randomUUID();
  expect(
    await site.importing("import.save", {
      collection: "reviews",
      run,
      entries: [
        row("spring", { words: "Loved it", email: "asha@example.com" }),
        row("autumn", { words: "Visit my shop", email: "tom@example.com" }),
      ],
    }),
  ).toEqual([null, null]);
  await site.staff("records.send_back", {
    collection: "reviews",
    id: "autumn",
    note: "Please remove the advertisement.",
  });
  const approved = await site.staff("records.approve", review);
  await site.staff("records.change", {
    ...review,
    version: approved.version,
    values: { words: "Ask Asha before posting" },
  });
  const result = await site.importing("import.publish", {
    collection: "reviews",
    run,
    entries: ["spring", "autumn"].map((id) => ({ id, languages: ["en"], publishedAt: null })),
  });
  const visible = await site.get("reviews", "spring", { withPrivate: true }, visitor);
  expect(visible).toMatchObject({ words: "Loved it" });
  expect(visible).not.toHaveProperty("email");
  expect(await site.get("reviews", "autumn", {}, visitor)).toBeNull();
  expect(result).toMatchObject([{ isStaffs: true }, { isStaffs: true }]);
});

async function openCourses() {
  const site = await openSite(
    siteOf({
      courses: collection("content", { title: text, slug: { kind: "slug", from: "title" } }),
    }),
  );
  const course = { collection: "courses", id: "wheel" };
  const save = (run: string, title: string) =>
    site.importing("import.save", {
      collection: "courses",
      run,
      entries: [row("wheel", { title })],
    });
  const publish = (run: string) =>
    site.importing("import.publish", {
      collection: "courses",
      run,
      entries: [{ id: "wheel", languages: ["en"], publishedAt: null }],
    });
  const open = async () => {
    const { state } = await site.staff("content.open", course);
    if (!state) throw new Error("The course has no draft.");
    return state;
  };
  return { site, course, save, open, publish };
}

it("lets an import revise its own publication but leaves the editor's next draft alone", async () => {
  const { site, course, save, open, publish } = await openCourses();
  const first = crypto.randomUUID();
  expect(await save(first, "Throwing")).toEqual([null]);
  expect(await publish(first)).toEqual([null]);
  expect(await save(crypto.randomUUID(), "Wheel throwing")).toEqual([null]);
  const state = await open();
  const draft = await site.staff("content.save_draft", {
    ...course,
    language: "en",
    revision: state.revision,
    seo: null,
    values: { title: "Beginner wheel class" },
  });
  const result = await save(crypto.randomUUID(), "Advanced wheel class");
  expect((await site.staff("content.open", course)).languages).toMatchObject([
    { values: { title: "Beginner wheel class" } },
  ]);
  expect(result).toMatchObject([{ isStaffs: true }]);
  expect(await site.get("courses", "wheel", {}, visitor)).toMatchObject({ title: "Throwing" });
  await site.staff("content.publish", { ...course, languages: ["en"], revision: draft.revision });
  expect(await site.get("courses", "wheel", {}, visitor)).toMatchObject({
    title: "Beginner wheel class",
  });
});

it("leaves a course alone after staff publish the imported draft", async () => {
  const { site, course, save, open } = await openCourses();
  expect(await save(crypto.randomUUID(), "Wheel throwing")).toEqual([null]);
  const state = await open();
  await site.staff("content.publish", { ...course, languages: ["en"], revision: state.revision });
  expect(await save(crypto.randomUUID(), "Evening classes")).toMatchObject([{ isStaffs: true }]);
  expect((await site.staff("content.open", course)).languages).toMatchObject([
    { values: { title: "Wheel throwing" } },
  ]);
});

it("reports an imported draft as unpublished while an earlier revision is live", async () => {
  const { site, save, publish } = await openCourses();
  const status = async () =>
    (await site.importing("import.open", { collection: "courses" })).entries;
  const first = crypto.randomUUID();
  await save(first, "Throwing");
  await publish(first);
  await save(crypto.randomUUID(), "Wheel throwing");
  expect(await site.get("courses", "wheel", {}, visitor)).toMatchObject({ title: "Throwing" });
  expect(await status()).toMatchObject([{ isPublished: false, isStaffs: false }]);

  await publish(crypto.randomUUID());
  expect(await site.get("courses", "wheel", {}, visitor)).toMatchObject({
    title: "Wheel throwing",
  });
  expect(await status()).toMatchObject([{ isPublished: true, isStaffs: false }]);
});

it("publishes only drafts owned by the import, even in a mixed batch", async () => {
  const { site, course, save } = await openCourses();
  const run = crypto.randomUUID();
  await save(run, "Wheel throwing");
  const { collection } = course;
  await site.staff("content.save_draft", {
    collection,
    id: "kiln",
    language: "en",
    values: { title: "Unannounced" },
    seo: null,
    revision: null,
  });
  const result = await site.importing("import.publish", {
    collection,
    run,
    entries: ["wheel", "kiln"].map((id) => ({ id, languages: ["en"], publishedAt: null })),
  });
  expect(await site.get(collection, "kiln", {}, visitor)).toBeNull();
  expect(await site.get(collection, "wheel", {}, visitor)).toMatchObject({
    title: "Wheel throwing",
  });
  expect(result).toMatchObject([null, { isStaffs: true }]);
});

it("checks and publishes an imported correction against the same live course", async () => {
  const classes = (options: string[]) =>
    siteOf({ courses: collection("content", { title: text, venue: { kind: "select", options } }) });
  const site = await openSite(classes(["Hall", "Garden"]));
  const collectionName = "courses";
  const course = (title: string) => row("wheel", { title, venue: "Hall" });
  const publish = async (title: string) => {
    const run = crypto.randomUUID();
    const batch = { collection: collectionName, run };
    expect(await site.importing("import.save", { ...batch, entries: [course(title)] })).toEqual([
      null,
    ]);
    expect(
      await site.importing("import.publish", {
        ...batch,
        entries: [{ id: "wheel", languages: ["en"], publishedAt: null }],
      }),
    ).toEqual([null]);
  };
  await publish("Throwing");
  await site.release(classes(["Garden"]));
  const { entry } = course("Wheel throwing");
  const [edit, copy] = await site.importing("import.check", {
    collection: collectionName,
    publish: true,
    files: [],
    entries: [entry, { ...entry, id: "copy" }],
  });
  expect(edit?.problems).toEqual([]);
  expect(copy?.problems).toMatchObject([{ field: "venue" }]);
  await publish("Wheel throwing");
  expect(await site.get(collectionName, "wheel", {}, visitor)).toMatchObject({
    title: "Wheel throwing",
    venue: "Hall",
  });
});

it("keeps both translations when an imported draft needs a shorter session title", async () => {
  const site = await openSite(
    siteOf(
      {
        courses: collection("content", {
          sessions: {
            kind: "list",
            fields: { title: { kind: "text", translated: true, maxLength: 8 } },
          },
        }),
      },
      { languages: ["en", "fr"] },
    ),
  );
  const course = { collection: "courses", id: "wheel" };
  const languages = [
    { language: "en", title: "Morning" },
    { language: "fr", title: "Cours du matin" },
  ].map(({ language, title }) => ({
    language,
    values: { sessions: [{ title }] },
    seo: { title: null, description: null },
    oldPaths: [],
  }));
  expect(
    await site.importing("import.save", {
      collection: course.collection,
      run: crypto.randomUUID(),
      entries: [{ entry: { id: course.id, languages }, source: JSON.stringify(languages) }],
    }),
  ).toEqual([null]);
  expect((await site.staff("content.open", course)).languages).toMatchObject([
    { values: { sessions: [{ title: "Morning" }] } },
    { values: { sessions: [{ title: "Cours du matin" }] } },
  ]);
});

it("rechecks an imported request's branch even when only its subject changes", async () => {
  const site = await openSite(
    siteOf({
      branches: collection("records", { name: text }),
      requests: collection(
        "records",
        { subject: text, branchId: { kind: "reference", to: "branches" } },
        { staffScope: "branchId" },
      ),
    }),
  );
  const { id: branchId } = await site.create("branches", { name: "Sydney" });
  const save = (values: Row) =>
    site.importing("import.save", {
      collection: "requests",
      run: crypto.randomUUID(),
      entries: [row("art", values)],
    });
  expect(await save({ subject: "Art", branchId })).toEqual([null]);
  await site.during(
    ask(records, "remove", { records: [{ collection: "branches", id: branchId }] }),
  );
  const values = { subject: "Painting" };
  const [checked] = await site.importing("import.check", {
    collection: "requests",
    publish: false,
    files: [],
    entries: [row("art", values).entry],
  });
  expect(checked?.problems).toHaveLength(1);
  expect(await save(values)).toMatchObject([{ isStaffs: false }]);
  expect(await site.get("requests", "art", {}, { staff: null })).toMatchObject({ subject: "Art" });
});

it("refuses a transfer imported under the definition before staff scope", async () => {
  const branches = collection("records", { name: text });
  const requests = collection("records", {
    subject: text,
    branchId: { kind: "reference", to: "branches" },
  });
  const site = await openSite(siteOf({ branches, requests }));
  const syd = await site.create("branches", { name: "Sydney" });
  const per = await site.create("branches", { name: "Perth" });
  const save = (values: Row) =>
    site.importing(
      "import.save",
      {
        collection: "requests",
        run: crypto.randomUUID(),
        entries: [row("art", values)],
      },
      { release: 1 },
    );
  expect(await save({ subject: "Art", branchId: syd.id })).toEqual([null]);
  await site.release(siteOf({ branches, requests: { ...requests, staffScope: "branchId" } }));
  expect(await save({ branchId: per.id })).toMatchObject([{ isStaffs: false }]);
  expect(await save({ subject: "Music" })).toEqual([null]);
  expect(await site.get("requests", "art", {}, { staff: null })).toMatchObject({
    subject: "Music",
    branchId: syd.id,
  });
});
