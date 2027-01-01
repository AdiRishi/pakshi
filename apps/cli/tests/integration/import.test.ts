import { once } from "node:events";
import { realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { shopCollections, type SiteDefinition, siteFormat } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { TestConsole } from "effect/testing";
import { expect, it } from "vitest";

import { importEntries } from "../../src/commands/import.ts";
import { AsJson } from "../../src/output.ts";
import { localSite } from "../local-site.ts";
import { openFolder, type OnFinish } from "../run-command.ts";

const shop = { path: "/$language/things/$slug", deliverTo: ["MU"], fields: {} };
const definition: SiteDefinition = {
  format: siteFormat,
  name: "Le Phare",
  timeZone: "Indian/Mauritius",
  languages: ["en", "fr"],
  collections: {
    news: {
      made: "content",
      path: "/$language/news/$slug",
      fields: {
        title: { kind: "text", translated: true },
        slug: { kind: "slug", from: "title", translated: true },
        photo: { kind: "image" },
        authorId: { kind: "reference", to: "authors" },
        body: { kind: "richText", translated: true },
      },
    },
    authors: { made: "content", fields: { name: { kind: "text" } } },
    guides: {
      made: "content",
      path: "/$slug",
      fields: {
        title: { kind: "text" },
        parentId: { kind: "reference", to: "guides", optional: true },
        slug: { kind: "slug", from: "title", under: "parentId" },
      },
    },
    front: {
      made: "single",
      fields: {
        headline: { kind: "text", translated: true },
        opens: { kind: "time" },
        facts: {
          kind: "list",
          fields: { year: { kind: "number" }, what: { kind: "text", translated: true } },
          optional: true,
        },
      },
    },
    models: {
      made: "records",
      unique: [["brand", "model"]],
      fields: { brand: { kind: "text" }, model: { kind: "text" }, stock: { kind: "number" } },
    },
    repairs: { made: "records", fields: { modelId: { kind: "reference", to: "models" } } },
    supplies: {
      made: "records",
      unique: [["name"]],
      fields: {
        name: { kind: "text" },
        left: { kind: "number", min: 0 },
        price: { kind: "money", currency: "EUR", optional: true },
        abroad: { kind: "price", currencies: ["EUR", "MUR"], optional: true },
        fresh: { kind: "boolean" },
        writerId: { kind: "reference", to: "authors", optional: true },
        shelfId: { kind: "reference", to: "shelves", optional: true },
      },
    },
    shelves: {
      made: "records",
      staff: "hidden",
      fields: {
        name: { kind: "text" },
        belowId: { kind: "reference", to: "shelves", optional: true },
      },
    },
    visits: { made: "records", fields: { day: { kind: "date" } } },
    loans: {
      made: "records",
      owned: true,
      whenAccountDeleted: "refuse",
      unique: [["accountId", "tool"]],
      fields: {
        tool: { kind: "text" },
        helperId: { kind: "account", optional: true },
      },
    },
    opinions: {
      made: "records",
      unique: [["words"]],
      fields: {
        words: { kind: "text" },
        productId: { kind: "reference", to: "shop/products" },
      },
    },
    ...shopCollections(shop),
    swaps: {
      made: "records",
      owned: true,
      whenAccountDeleted: "keep",
      fields: { what: { kind: "text" }, helperId: { kind: "account", optional: true } },
    },
    quotes: {
      made: "records",
      moderated: true,
      unique: [["words"]],
      fields: { words: { kind: "text" } },
    },
  },
  pages: {},
  accounts: {
    join: { domains: ["school.example"] },
    signInWith: ["email"],
    fields: { city: { kind: "text" } },
  },
  email: { from: "hello@site.example" },
  payments: { currencies: { EUR: "stripe" } },
  shop,
  secrets: [],
  handlers: {
    events: [{ event: "content.published", name: "Send the news" }],
    checks: ["guides", "shelves", "swaps"],
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
};

const listing = { search: null, where: {}, orderBy: [], limit: 100, cursor: null };

async function openImport(onTestFinished: OnFinish) {
  const heard: string[] = [];
  const { folder, runtime, connect } = await localSite(
    onTestFinished,
    definition,
    ({ handler, input }) => {
      if (handler.startsWith("event:")) heard.push(handler);
      if (!handler.startsWith("check:")) return { ok: null };
      const { entries } = Schema.decodeUnknownSync(
        Schema.Struct({ entries: Schema.Array(Schema.Struct({ entry: Schema.JsonObject })) }),
      )(input);
      return {
        ok: entries.map(({ entry }) => {
          if (handler === "check:swaps" && entry["accountId"] === entry["helperId"])
            return { refused: "Nobody helps themselves." };
          if (
            handler === "check:guides" &&
            typeof entry["title"] === "string" &&
            entry["title"].startsWith("Secret")
          )
            return { refused: { title: "Not for visitors." } };
          return null;
        }),
      };
    },
  );
  const staff = createStaffClient({ send: runtime.askAsStaff });

  const listContent = async (collection: string) =>
    (
      await staff.call("content.list", {
        collection,
        language: "en",
        show: "all",
        ...listing,
      })
    ).items;
  const listNews = () => listContent("news");
  const find = async (title: string) => {
    const found = (await listNews()).find((entry) => entry.title === title);
    if (!found) throw new Error(`There is no entry called ${title}.`);
    return found;
  };
  /** What the site's code gets from the Runtime. */
  async function ask(call: string, input: Json) {
    const answer = await runtime.ask(
      new Request("https://runtime/call", {
        method: "POST",
        body: JSON.stringify({
          call,
          input,
          visitor: null,
          extension: null,
          run: null,
          pressedBy: null,
          actor: "business",
        }),
      }),
    );
    const reply = await answer.json();
    return Schema.decodeUnknownSync(Schema.Struct({ ok: Schema.Json }))(reply).ok;
  }
  const productsIn = (category: string) =>
    ask("shop.products.list", { category, search: null, limit: 25, cursor: null, language: "en" });
  const readNews = (id: string, language: string) =>
    ask("data.get", {
      collection: "news",
      by: { id },
      language,
      include: ["author"],
      withPrivate: false,
    });
  const findMoved = (path: string) => ask("data.find_moved", { path });

  const listStock = async () =>
    (await staff.call("records.list", { collection: "supplies", show: "all", ...listing })).items;

  const writeEntry = (name: string, entry: { readonly [name: string]: Json }) =>
    folder.write(`${name}.json`, JSON.stringify(entry));
  const run = (
    collection: string,
    path: string,
    {
      publish = false,
      dryRun = false,
      numberLocale,
    }: { publish?: boolean; dryRun?: boolean; numberLocale?: string } = {},
  ) =>
    importEntries({
      collection,
      folder: resolve(folder.path, path),
      local: true,
      publish,
      dryRun,
      numberLocale,
    }).pipe(
      // Resolve the local server file inside this project without changing the process working directory.
      Effect.updateService(FileSystem.FileSystem, (fs) => ({
        ...fs,
        realPath: (path) => fs.realPath(resolve(folder.path, path)),
        readFileString: (path, encoding) => fs.readFileString(resolve(folder.path, path), encoding),
      })),
      Effect.provideService(AsJson, true),
      Effect.provide([NodeServices.layer, TestConsole.layer]),
      Effect.map(({ data }) => data),
      Effect.runPromise,
    );
  await connect();
  await folder.write("news/pictures/harbour.png", pixel);
  await writeEntry("authors/maria", { fields: { name: "Maria" } });
  return {
    folder,
    staff,
    run,
    ask,
    runtime,
    heard,
    connect,
    listContent,
    listNews,
    find,
    findMoved,
    readNews,
    productsIn,
    listStock,
    writeEntry,
  };
}

/** A picture of one pixel. */
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const article = (title: string, more: { readonly [name: string]: Json } = {}) => ({
  title,
  photo: { file: "pictures/harbour.png", alt: "The harbour" },
  authorId: "maria",
  body: "<p>Rain.</p>",
  ...more,
});

it("refuses live --publish before opening the project and directs staff to Studio", async ({
  onTestFinished,
}) => {
  const folder = await openFolder(onTestFinished);
  const { code, stderr } = await folder.pakshi("import", "news", "news", "--publish");
  expect(code).toBe(1);
  expect(stderr).toContain("--local");
  expect(stderr).toContain("Studio");
});

it("reconnects to the new development server after the old one stops", async ({
  onTestFinished,
}) => {
  const { folder, connect, listContent } = await openImport(onTestFinished);
  const old = createServer((_, response) => {
    connect().then(
      () => response.destroy(),
      (error: Error) => response.destroy(error),
    );
  });
  onTestFinished(() => old[Symbol.asyncDispose]());
  old.listen(0, "127.0.0.1");
  await once(old, "listening");
  const address = old.address();
  if (!address || typeof address === "string") throw new Error("Missing local port");
  await folder.write(
    ".pakshi/runtime.json",
    JSON.stringify({
      root: await realpath(folder.path),
      url: "http://127.0.0.1:" + address.port,
      key: "expired",
    }),
  );
  const result = await folder.pakshi("import", "authors", "authors", "--local", "--json");
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ new: ["maria"] });
  expect(await listContent("authors")).toMatchObject([{ title: "Maria" }]);
});

it("lists every mistake of every file, and imports nothing", async ({ onTestFinished }) => {
  const { folder, writeEntry, listNews } = await openImport(onTestFinished);
  await folder.write("secret.png", pixel);
  await writeEntry("news/one", {
    fields: article("One", { titel: "x", photo: { file: "../secret.png" }, authorId: "nobody" }),
    oldAddresses: ["/one.html"],
  });
  await writeEntry("news/two", {
    fields: {
      body: '<table><tr><td><h2>Old</h2></td></tr></table><img src="https://old.example/a.png">',
      authorId: "nobody",
    },
    publishedAt: "yesterday",
    oldAddresses: ["/one.html"],
  });
  const { code, stderr } = await folder.pakshi("import", "news", "news", "--publish", "--local");
  expect(code).toBe(1);
  for (const problem of [
    /one\.json: titel/u,
    /one\.json: photo.*\.\.\/secret\.png/u,
    /one\.json: authorId.*nobody.*authors/u,
    /two\.json: body.*<table>/u,
    /two\.json: body.*old\.example\/a\.png/u,
    /two\.json: photo.*required/u,
    /two\.json: .*en.*title.*required/u,
    /two\.json: publishedAt/u,
    /two\.json: .*one\.json.*one\.html/u,
  ])
    expect(stderr).toMatch(problem);
  expect(await listNews()).toEqual([]);
});

it("publishes a historical article with its local date and translated redirects without notifying subscribers", async ({
  onTestFinished,
}) => {
  const { writeEntry, run, runtime, readNews, heard, find, findMoved } =
    await openImport(onTestFinished);
  await writeEntry("news/storm", {
    fields: article("Storm over the harbour"),
    publishedAt: "2019-05-04 09:30",
    oldAddresses: ["/2019/05/storm.html", "https://old.example/index.php?id=7"],
    translations: {
      fr: { fields: { title: "Tempête", body: "<p>Pluie.</p>" }, oldAddresses: ["/fr/7"] },
    },
  });
  expect(await run("authors", "authors", { publish: true })).toMatchObject({
    published: ["maria"],
  });
  expect(await run("news", "news")).toMatchObject({ new: ["storm"], published: [] });
  expect(await findMoved("/2019/05/storm.html")).toBeNull();
  expect(await run("news", "news", { publish: true })).toMatchObject({
    same: ["storm"],
    published: ["storm"],
  });

  expect(await findMoved("/2019/05/storm.html/?utm_source=x")).toBe(
    "/en/news/storm-over-the-harbour",
  );
  expect(await findMoved("/index.php?id=7")).toBe("/en/news/storm-over-the-harbour");
  expect(await findMoved("/index.php?id=8")).toBeNull();
  expect(await findMoved("/fr/7")).toBe("/fr/news/tempete");

  const { id } = await find("Storm over the harbour");
  expect(await readNews(id, "en")).toMatchObject({
    publishedAt: { $date: "2019-05-04T05:30:00.000Z" },
    author: { name: "Maria" },
    photo: { $image: { alt: "The harbour", width: 1 } },
  });
  expect(await readNews(id, "fr")).toMatchObject({
    title: "Tempête",
    body: { $text: { document: { content: [{ content: [{ text: "Pluie." }] }] } } },
  });
  await runtime.settle();
  expect(heard).toEqual([]);
});

it("preserves links, nested lists and captioned images when importing HTML", async ({
  onTestFinished,
}) => {
  const { writeEntry, run, find, readNews } = await openImport(onTestFinished);
  await writeEntry("news/wind", {
    fields: article("Wind", {
      body: `<div><!-- a comment --><h1>Wind</h1>
        <p>It <b>blew</b> &amp; <a href="/2019/other.html">rained</a>.<br>All night.</p>
        <ul><li>One<ol><li>Two</li></ol></li></ul>
        <figure><img src="pictures/harbour.png" alt="Waves"><figcaption>Waves</figcaption></figure></div>`,
    }),
  });
  await run("authors", "authors", { publish: true });
  await run("news", "news", { publish: true });
  const { id } = await find("Wind");
  const words = (text: string) => ({ type: "text", text });
  const line = (...content: Json[]) => ({ type: "paragraph", content });
  const content = [
    { type: "heading", attrs: { level: 2 }, content: [words("Wind")] },
    line(
      words("It "),
      { ...words("blew"), marks: [{ type: "bold" }] },
      words(" & "),
      {
        ...words("rained"),
        marks: [{ type: "link", attrs: { href: { $path: "/2019/other.html" } } }],
      },
      words("."),
      { type: "hardBreak" },
      words("All night."),
    ),
    {
      type: "bulletList",
      content: [
        {
          content: [
            line(words("One")),
            { type: "orderedList", content: [{ content: [line(words("Two"))] }] },
          ],
        },
      ],
    },
    { type: "image", attrs: { image: { $image: { alt: "Waves", width: 1 } } } },
    line(words("Waves")),
  ];
  expect(await readNews(id, "en")).toMatchObject({
    body: { $text: { document: { content } } },
  });
});

it("leaves the old addresses alone that staff have added, changed or deleted", async ({
  onTestFinished,
}) => {
  const { folder, writeEntry, run, staff, find, findMoved } = await openImport(onTestFinished);
  await run("authors", "authors", { publish: true });
  const write = (name: string, title: string) =>
    writeEntry(`old/${name}`, { fields: article(title), oldAddresses: [`/${name}.html`] });
  await writeEntry("news/other", { fields: article("Other") });
  await run("news", "news", { publish: true });
  const other = { collection: "news", id: (await find("Other")).id, language: "en" };
  const save = (path: string, was: string | null = null) =>
    staff.call("old_addresses.save", { path, was, to: other });
  await save("/added.html");
  await folder.write("old/pictures/harbour.png", pixel);
  for (const name of ["added", "changed", "deleted", "same"]) await write(name, `First ${name}`);
  await run("news", "old", { publish: true });
  await save("/changed.html", "/changed.html");
  await staff.call("old_addresses.delete", { path: "/deleted.html" });

  for (const name of ["added", "changed", "deleted", "same"]) await write(name, `Second ${name}`);
  await writeEntry("old/twin", { fields: article("Twin"), oldAddresses: ["/Same.html"] });
  const { changed, remarks } = await run("news", "old", { publish: true });
  expect(changed).toEqual(["added", "changed", "deleted", "same"]);
  expect(remarks).toContainEqual(expect.stringMatching(/twin\.json.*Same\.html.*same\.html/u));
  for (const path of ["/added.html", "/changed.html", "/deleted.html"])
    expect(remarks).toContainEqual(expect.stringContaining(path));
  const { items } = await staff.call("old_addresses.list", {
    search: null,
    cursor: null,
    show: "staff",
  });
  expect(items.map(({ path }) => path).toSorted()).toEqual(["/added.html", "/changed.html"]);
  expect(await findMoved("/added.html")).toBe("/en/news/other");
  expect(await findMoved("/changed.html")).toBe("/en/news/other");
  expect(await findMoved("/deleted.html")).toBeNull();
  expect(await findMoved("/same.html")).toBe("/en/news/first-same");
});

it("gives each entry its own address, and the one that a file names to that entry", async ({
  onTestFinished,
}) => {
  const { folder, writeEntry, run, staff, findMoved } = await openImport(onTestFinished);
  await run("authors", "authors");
  const names = Array.from({ length: 60 }, (_, index) => `gale-${index + 10}`);
  for (const name of names)
    await writeEntry(`gales/${name}`, {
      fields: article("Gale", {
        photo: { file: "harbour.png" },
        ...(name === "gale-69" && { slug: "gale" }),
      }),
      oldAddresses: [`/${name}`],
    });
  await folder.write("gales/harbour.png", pixel);
  expect(await run("news", "gales", { publish: true })).toMatchObject({
    published: { length: 60 },
  });
  const ofNews = { kind: "collection", collection: "news", id: "news" };
  const { items } = await staff.call("activity.list", {
    thing: ofNews,
    search: null,
    cursor: null,
  });
  expect(items[0]).toMatchObject({
    says: "Imported into News",
    by: { name: "Import" },
    changes: [
      { label: "Imported", after: 60 },
      { label: "Published", after: 60 },
    ],
  });
  const addresses = await Promise.all(names.map((name) => findMoved(`/${name}`)));
  expect(addresses.at(-1)).toBe("/en/news/gale");
  expect(addresses).not.toContain(null);
  expect(new Set(addresses).size).toBe(60);
});

it("lists both rejected guides without saving a valid sibling", async ({ onTestFinished }) => {
  const { folder, writeEntry, listContent } = await openImport(onTestFinished);
  await writeEntry("guides/tides", { fields: { title: "Tides" } });
  await writeEntry("guides/cave", { fields: { title: "Secret cave" } });
  await writeEntry("guides/hut", { fields: { title: "Secret hut" } });
  const { code, stderr } = await folder.pakshi(
    "import",
    "guides",
    "guides",
    "--publish",
    "--local",
  );
  expect(code).toBe(1);
  for (const name of ["cave", "hut"])
    expect(stderr).toContain(`${name}.json: title is refused by the site: Not for visitors.`);
  expect(await listContent("guides")).toEqual([]);
});

it("publishes a page after the one above it, also when they are far apart in the folder", async ({
  onTestFinished,
}) => {
  const { writeEntry, run, ask } = await openImport(onTestFinished);
  await writeEntry("guides/a-crew", { fields: { title: "Crew", parentId: "z-boats" } });
  for (let number = 1; number <= 60; number += 1)
    await writeEntry(`guides/m-${number}`, { fields: { title: `Harbour ${number}` } });
  await writeEntry("guides/z-boats", { fields: { title: "Boats" } });
  expect((await run("guides", "guides", { publish: true })).published).toHaveLength(62);
  const asked = { collection: "guides", language: "en", include: [], withPrivate: false };
  expect(await ask("data.get", { ...asked, by: { key: { slug: "boats/crew" } } })).toMatchObject({
    title: "Crew",
    url: { $path: "/boats/crew" },
  });
});

it("previews corrections without writing and keeps staff edits, withdrawals and deletions on reimport", async ({
  onTestFinished,
}) => {
  const { writeEntry, run, staff, listNews, find } = await openImport(onTestFinished);
  await run("authors", "authors");
  const names = ["rewritten", "withdrawn", "deleted", "corrected", "untouched"];
  for (const name of names) await writeEntry(`news/${name}`, { fields: article(name) });
  expect(await run("news", "news", { publish: true })).toMatchObject({
    published: names.toSorted(),
  });

  const [rewritten, withdrawn, deleted] = [
    await find("rewritten"),
    await find("withdrawn"),
    await find("deleted"),
  ];
  const collection = "news";
  await staff.call("content.save_draft", {
    collection,
    id: rewritten.id,
    language: "en",
    values: { title: "By staff" },
    seo: null,
    revision: rewritten.revision,
  });
  await staff.call("content.unpublish", {
    collection,
    id: withdrawn.id,
    revision: withdrawn.revision,
    languages: ["en"],
  });
  await staff.call("content.delete", { collection, id: deleted.id, revision: deleted.revision });

  for (const name of names.filter((one) => one !== "untouched"))
    await writeEntry(`news/${name}`, { fields: article(`${name} again`) });
  const before = await listNews();
  expect(await run("news", "news", { publish: true, dryRun: true })).toMatchObject({
    dryRun: true,
    changed: ["corrected"],
    left: ["deleted", "rewritten", "withdrawn"],
  });
  expect(await listNews()).toEqual(before);
  expect(await run("news", "news", { publish: true })).toMatchObject({
    new: [],
    changed: ["corrected"],
    same: ["untouched"],
    left: ["deleted", "rewritten", "withdrawn"],
    published: ["corrected"],
  });
  const after = await listNews();
  expect(after.map(({ title }) => title)).toEqual(
    expect.arrayContaining(["By staff", "withdrawn", "corrected again", "untouched"]),
  );
  expect(after).toHaveLength(4);
  expect((await find("withdrawn")).published).toEqual([]);
});

it("rejects a shorter translated list without creating a partial draft", async ({
  onTestFinished,
}) => {
  const { writeEntry, run, staff } = await openImport(onTestFinished);
  const facts = [
    { year: 1904, what: "Founded" },
    { year: 1950, what: "Moved" },
  ];
  await writeEntry("front/texts", {
    fields: { headline: "Welcome", opens: "09:00", facts },
    translations: { fr: { fields: { headline: "Bienvenue", facts: [{ what: "Fondé" }] } } },
  });
  await expect(run("front", "front")).rejects.toMatchObject({
    _tag: "MistakesFound",
    message: expect.stringMatching(/fr.*facts.*1.*en.*2/u),
  });
  expect((await staff.call("content.open", { collection: "front", id: "front" })).state).toBeNull();
});

it("fills in a single in all of its languages, until staff have changed it", async ({
  onTestFinished,
}) => {
  const { writeEntry, run, staff, ask, listContent } = await openImport(onTestFinished);
  const front = {
    fields: { headline: "Welcome", opens: "09:00", facts: [{ year: 1904, what: "Founded" }] },
    translations: { fr: { fields: { headline: "Bienvenue", facts: [{ what: "Fondé" }] } } },
  };
  await writeEntry("front/texts", front);
  expect(await run("front", "front", { publish: true })).toMatchObject({ published: ["texts"] });
  const read = (language: string) =>
    ask("data.get", {
      collection: "front",
      by: { id: "front" },
      language,
      include: [],
      withPrivate: false,
    });
  expect(await read("en")).toMatchObject({ facts: [{ year: 1904, what: "Founded" }] });
  expect(await read("fr")).toMatchObject({
    headline: "Bienvenue",
    opens: "09:00",
    facts: [{ year: 1904, what: "Fondé" }],
  });
  expect(await run("front", "front", { publish: true })).toMatchObject({ same: ["texts"] });

  const { state } = await staff.call("content.open", { collection: "front", id: "front" });
  await staff.call("content.save_draft", {
    collection: "front",
    id: "front",
    language: "en",
    values: { headline: "By staff" },
    seo: null,
    revision: state?.revision ?? null,
  });
  await writeEntry("front/texts", { fields: { headline: "Again", opens: "10:00" } });
  expect(await run("front", "front", { publish: true })).toMatchObject({ left: ["texts"] });
  expect(await read("en")).toMatchObject({ headline: "Welcome", opens: "09:00" });
  expect(await listContent("front")).toMatchObject([{ title: "By staff" }]);
});

it.for([
  { collection: "supplies", file: "supplies.csv", header: "name,fresh,left" },
  { collection: "shop/products", file: "products.csv", header: "Product,Stock,Price" },
])(
  "rejects extra values in $file before saving any rows",
  async ({ collection, file, header }, { onTestFinished }) => {
    const { folder, run, listStock, listContent } = await openImport(onTestFinished);
    const write = (...rows: string[]) =>
      folder.write(`sheets/${file}`, [header, '"Rice, brown",1,1000,,', "", ...rows].join("\n"));
    await write('"Beans,\nred",0,1,000', "Peas,1,50,,extra");
    for (const dryRun of [true, false]) {
      await expect(run(collection, "sheets", { dryRun })).rejects.toMatchObject({
        _tag: "MistakesFound",
        mistakes: [
          expect.stringContaining(`${file} line 4: has more cells than the header`),
          expect.stringContaining(`${file} line 6: has more cells than the header`),
        ],
      });
    }
    expect(await (collection === "supplies" ? listStock() : listContent(collection))).toEqual([]);

    await write("Beans,0,1000");
    expect(await run(collection, "sheets")).toMatchObject({ new: ["Rice, brown", "Beans"] });
  },
);

it("preserves staff counts and regional prices when a spreadsheet is imported again", async ({
  onTestFinished,
}) => {
  const { folder, run, staff, listStock, listContent } = await openImport(onTestFinished);
  await run("authors", "authors", { publish: true });
  const table = (...rows: string[]) =>
    folder.write("sheets/supplies.csv", `\uFEFF${rows.join("\r\n")}\r\n`);
  await table(
    "name;left;price;abroad;fresh;writerId",
    '"Beans; ""red""";12;1 250,50;1,80 EUR,90 MUR;oui;maria',
    "Rice;3;;;non;",
    "Milk;7;2 EUR;;yes;",
  );
  expect(await run("supplies", "sheets")).toMatchObject({ new: ['Beans; "red"', "Rice", "Milk"] });
  expect(await run("supplies", "sheets")).toMatchObject({ new: [], same: { length: 3 } });
  const known = new Map((await listStock()).map((record) => [record.title, record]));
  const [maria] = await listContent("authors");
  if (!maria) throw new Error("Missing author");
  expect(known.get('Beans; "red"')?.values).toMatchObject({
    left: 12,
    price: { $money: [125_050, "EUR"] },
    abroad: { EUR: { $money: [180, "EUR"] }, MUR: { $money: [9000, "MUR"] } },
    fresh: true,
    writerId: maria.id,
  });

  const rice = known.get("Rice");
  if (!rice) throw new Error("There is no rice.");
  await staff.call("records.change", {
    collection: "supplies",
    id: rice.id,
    version: rice.version,
    values: { left: 1 },
  });
  await table("name;left;fresh", "Rice;5;non", "Milk;8;oui");
  expect(await run("supplies", "sheets")).toMatchObject({ changed: ["Milk"], left: ["Rice"] });
  const after = (await listStock()).map(({ title, values }) => [title, values["left"]]);
  expect(Object.fromEntries(after)).toEqual({ 'Beans; "red"': 12, Rice: 1, Milk: 8 });
});

it("approves records only if whoever imports them says so", async ({ onTestFinished }) => {
  const { folder, run, ask } = await openImport(onTestFinished);
  await folder.write("sheets/quotes.csv", "words\nA gem\nSo kind\n");
  const countOnline = () => ask("data.count", { collection: "quotes", language: null, where: {} });
  expect(await run("quotes", "sheets")).toMatchObject({ new: ["A gem", "So kind"], published: [] });
  expect(await countOnline()).toBe(0);
  expect(await run("quotes", "sheets", { publish: true })).toMatchObject({
    published: { length: 2 },
  });
  expect(await countOnline()).toBe(2);
  expect(await run("quotes", "sheets", { publish: true })).toMatchObject({ published: [] });
});

it("matches owners regardless of email case and keeps deleted accounts out of reimports", async ({
  onTestFinished,
}) => {
  const { folder, run, staff } = await openImport(onTestFinished);
  const lines = ["email,name,city", "zoe@school.example,Zoe,", "Asha@Home.example,Asha Rao,Leeds"];
  await folder.write("sheets/accounts.csv", lines.join("\n"));
  expect(await run("accounts", "sheets")).toMatchObject({
    // An answer goes into logs, so it says no address.
    new: ["accounts.csv line 2", "accounts.csv line 3"],
  });
  const table = (...lines: string[]) =>
    folder.write("sheets/loans.csv", ["account,tool,helperId", ...lines].join("\n"));
  await table("ASHA@home.example,Drill,", "tom@home.example,Saw,asha@HOME.example");
  const borrowed = await run("loans", "sheets");
  expect(borrowed).toMatchObject({ new: ["loans.csv line 2", "loans.csv line 3"], uninvited: 2 });
  expect(JSON.stringify(borrowed)).not.toContain("@");
  await table("asha@home.example,Drill,", "Tom@home.example,Saw,asha@home.example");
  expect(await run("loans", "sheets")).toMatchObject({ new: [], same: { length: 2 } });

  const people = await staff.call("accounts.list", { ...listing, where: {} });
  expect(Object.fromEntries(people.items.map(({ email, name }) => [email, name]))).toEqual({
    "tom@home.example": null,
    "asha@home.example": "Asha Rao",
    "zoe@school.example": "Zoe",
  });
  const loans = await staff.call("records.list", { collection: "loans", show: "all", ...listing });
  const owners = loans.items.map(({ title, account }) => [title, account?.email]);
  expect(Object.fromEntries(owners)).toEqual({
    Drill: "asha@home.example",
    Saw: "tom@home.example",
  });

  // Whoever is gone stays away, also if the file says something new about them.
  const zoe = people.items.find(({ email }) => email === "zoe@school.example");
  if (!zoe) throw new Error("Missing Zoe");
  await staff.call("accounts.delete", { id: zoe.id });
  await folder.write("sheets/accounts.csv", "email,name\nzoe@school.example,Zoe Again\n");
  expect(await run("accounts", "sheets")).toMatchObject({ left: ["accounts.csv line 2"] });

  expect(
    (await staff.call("accounts.list", listing)).items.map(({ email }) => email),
  ).not.toContain("zoe@school.example");
});

it("moves a numbered loan to its new owner and preserves that owner on a partial edit", async ({
  onTestFinished,
}) => {
  const { folder, run, staff } = await openImport(onTestFinished);
  await folder.write("moved/loans.csv", "id,account,tool\n7,asha@home.example,Rope\n");
  await run("loans", "moved");
  await folder.write("moved/loans.csv", "id,account,tool\n7,tom@home.example,Rope\n");
  expect(await run("loans", "moved")).toMatchObject({ changed: ["7"] });
  const { items } = await staff.call("records.list", {
    collection: "loans",
    show: "all",
    ...listing,
  });
  expect(items.find(({ title }) => title === "Rope")?.account?.email).toBe("tom@home.example");
  // A small file can correct one thing. What it has no column for stays, also whose it is.
  await folder.write("moved/loans.csv", "id,tool\n7,Long rope\n");
  expect(await run("loans", "moved")).toMatchObject({ changed: ["7"] });
  const after = await staff.call("records.list", { collection: "loans", show: "all", ...listing });
  expect(after.items.find(({ title }) => title === "Long rope")?.account?.email).toBe(
    "tom@home.example",
  );
});

it("reports invalid owners, helpers and duplicate loans without creating accounts", async ({
  onTestFinished,
}) => {
  const { folder, staff } = await openImport(onTestFinished);
  const table = (...lines: string[]) =>
    folder.write("sheets/loans.csv", ["account,tool,helperId", ...lines].join("\n"));
  await table(
    "asha,Axe,",
    ",Rake,",
    "asha@home.example,Hoe,tom",
    "a@home.example,Fork,",
    "A@home.example,Fork,",
    ",Rake,",
  );
  const { code, stdout, stderr } = await folder.pakshi("import", "loans", "sheets", "--local");
  expect(code).toBe(1);
  expect(stderr).toMatch(/loans\.csv line 2\b.*account.*email/u);
  expect(stderr).toMatch(/loans\.csv line 3\b.*account.*email/u);
  expect(stderr).toMatch(/loans\.csv line 4\b.*helperId.*email/u);
  expect(stderr).toMatch(/loans\.csv line 6\b.*account.*tool.*line 5\b/u);
  expect(stderr).toMatch(/loans\.csv line 7\b.*line 3\b.*empty.*"id"/u);
  expect(stdout + stderr).not.toContain("@home.example");
  expect((await staff.call("accounts.list", listing)).items).toEqual([]);
  expect(
    (await staff.call("records.list", { collection: "loans", show: "all", ...listing })).items,
  ).toEqual([]);
});

it("links opinions to the same product by slug and filename", async ({ onTestFinished }) => {
  const { folder, run, staff, listContent } = await openImport(onTestFinished);
  const mug = { title: "Blue mug", variants: [{ price: 12 }] };
  await folder.write("goods/mug-1.json", JSON.stringify({ fields: mug }));
  expect(await run("shop/products", "goods", { publish: true })).toMatchObject({
    published: ["mug-1"],
  });
  const rows = ["words,productId", "Heavy,blue-mug", "Light,mug-1"];
  await folder.write("said/opinions.csv", rows.join("\n"));
  expect(await run("opinions", "said")).toMatchObject({ new: ["Heavy", "Light"] });
  const { items } = await staff.call("records.list", {
    collection: "opinions",
    show: "all",
    ...listing,
  });
  const [product] = await listContent("shop/products");
  if (!product) throw new Error("Missing mug");
  expect(items.map(({ values }) => values["productId"])).toEqual([product.id, product.id]);
});

it("brings products of a spreadsheet with their categories, stock and pictures", async ({
  onTestFinished,
}) => {
  const { folder, run, runtime, productsIn } = await openImport(onTestFinished);
  const rows = [
    "Product,Description,Categories,Option 1,Value 1,Price,Stock,SKU,Pictures,Supplier",
    "Red kite,<p>Flies <strong>high</strong>.</p>,Toys > Kites,Size,S,20,3,KITE-S,kite.png,Ali",
    "Red kite,,,Size,L,30,∞,KITE-L,,",
    "String,,Toys,,,4,10,STRING,,",
  ];
  await folder.write("toys/kite.png", pixel);
  await folder.write("toys/products.csv", rows.join("\n"));
  expect(await run("shop/products", "toys", { dryRun: true })).toMatchObject({
    new: ["Red kite", "String"],
  });
  expect(await run("shop/products", "toys", { publish: true })).toMatchObject({
    new: ["Red kite", "String"],
    published: ["Red kite", "String"],
    remarks: ["Nobody knows what these columns are, so they were left out: Supplier."],
  });
  await runtime.settle();
  expect(await productsIn("toys")).toMatchObject({
    items: [
      { title: "String" },
      {
        title: "Red kite",
        images: [{ $image: { width: 1 } }],
        categories: [{ title: "Kites" }],
        variants: [
          { options: { Size: "S" }, price: { $money: [2000, "EUR"] }, inStock: true },
          { options: { Size: "L" }, inStock: true },
        ],
      },
    ],
  });
  expect(await run("shop/products", "toys", { publish: true })).toMatchObject({
    same: ["Red kite", "String"],
    published: [],
  });
});

it("rejects a nonnumeric price before adding a spreadsheet product", async ({ onTestFinished }) => {
  const { folder, run, listContent } = await openImport(onTestFinished);
  await folder.write("toys/products.csv", ["Product,Price", "Kite,cheap"].join("\n"));
  await expect(run("shop/products", "toys")).rejects.toMatchObject({
    _tag: "MistakesFound",
    message: expect.stringMatching(/products.csv line 2.*price.*cheap/u),
  });
  expect(await listContent("shop/products")).toEqual([]);
});

it("updates the small cap price without undoing the staff price for the large cap", async ({
  onTestFinished,
}) => {
  const { folder, run, staff, listContent } = await openImport(onTestFinished);
  const write = (small: number) =>
    folder.write(
      "caps/cap.json",
      JSON.stringify({
        fields: {
          title: "Wool cap",
          variants: [
            { options: [{ name: "Size", value: "S" }], price: small, recommended: 30 },
            { options: [{ name: "Size", value: "L" }], price: 22 },
          ],
        },
      }),
    );
  await write(20);
  await run("shop/products", "caps", { publish: true });
  const items = await listContent("shop/products");
  const product = items.find(({ title }) => title === "Wool cap")?.id ?? "";
  const variants = await staff.call("stock.of", { products: [product] });
  const small = variants.find(({ options }) => options["Size"] === "S");
  const large = variants.find(({ options }) => options["Size"] === "L");
  if (!small || !large) throw new Error("Missing cap size");
  const pricesNow = async () => {
    const prices = await staff.call("shop.prices", { products: [product] });
    return [small, large].map(({ variant }) => prices.find((price) => price.variant === variant));
  };
  expect(await pricesNow()).toMatchObject([
    { price: { $money: [2000, "EUR"] }, recommended: { $money: [3000, "EUR"] }, isOnSale: true },
    { price: { $money: [2200, "EUR"] }, recommended: null, isOnSale: true },
  ]);

  await staff.call("shop.set_prices", {
    changes: [
      {
        product,
        variant: large.variant,
        price: { from: { $money: [2200, "EUR"] }, to: { $money: [2500, "EUR"] } },
      },
    ],
  });
  await write(28);
  await run("shop/products", "caps", { publish: true });
  expect(await pricesNow()).toMatchObject([
    { price: { $money: [2800, "EUR"] } },
    { price: { $money: [2500, "EUR"] } },
  ]);
});

it("refuses to publish a product file without a price", async ({ onTestFinished }) => {
  const { folder, run, listContent } = await openImport(onTestFinished);
  await folder.write(
    "bare/bare.json",
    JSON.stringify({ fields: { title: "Bare", variants: [{}] } }),
  );
  await expect(run("shop/products", "bare", { publish: true })).rejects.toMatchObject({
    _tag: "MistakesFound",
    message: expect.stringContaining("variants.1.price"),
  });
  expect(await listContent("shop/products")).toEqual([]);
});

it("keeps stock with its size when an import renames a product and reverses its variants", async ({
  onTestFinished,
}) => {
  const { folder, run, staff, listContent } = await openImport(onTestFinished);
  const write = (title: string, sizes: string[]) =>
    folder.write(
      "caps/cap.json",
      JSON.stringify({
        fields: {
          title,
          variants: sizes.map((value) => ({
            options: [{ name: "Size", value }],
            price: 20,
          })),
        },
      }),
    );
  await write("Wool cap", ["S", "L"]);
  await run("shop/products", "caps", { publish: true });
  const items = await listContent("shop/products");
  const product = items.find(({ title }) => title === "Wool cap")?.id ?? "";
  const stockNow = async () =>
    (await staff.call("stock.of", { products: [product] })).map(
      ({ variant, options, free, revision }) => ({
        variant,
        size: options["Size"],
        free,
        revision,
      }),
    );
  await staff.call("stock.count", {
    once: "counted",
    changes: (await stockNow()).map(({ variant, size, revision }) => ({
      product,
      variant,
      revision,
      from: 0,
      to: size === "S" ? 4 : 7,
    })),
  });

  await write("Warm wool cap", ["L", "S"]);
  expect(await run("shop/products", "caps", { publish: true })).toMatchObject({ changed: ["cap"] });
  expect(Object.fromEntries((await stockNow()).map(({ size, free }) => [size, free]))).toEqual({
    S: 4,
    L: 7,
  });
});

it("summarizes twelve missing shelf references with the first three row numbers", async ({
  onTestFinished,
}) => {
  const { folder } = await openImport(onTestFinished);
  const rows = Array.from({ length: 12 }, (_, place) => `Tin ${place},1,yes,nowhere`);
  rows[1] = "Tin 1,1,yes,asha@home.example Shelf";
  await folder.write("many/supplies.csv", ["name,left,fresh,shelfId", ...rows].join("\n"));
  const { code, stdout, stderr } = await folder.pakshi("import", "supplies", "many", "--local");
  expect(code).toBe(1);
  expect(stderr).toMatch(/shelfId.*shelves.*nowhere.*private ID/u);
  expect(stderr).toMatch(/\b12 times\b/u);
  expect(stderr).toContain("Import shelves first");
  expect(stderr).toContain("saved record ID");
  expect(stdout + stderr).not.toContain("@");
  expect(stderr.match(/supplies.csv line \d+/gu)).toEqual([
    "supplies.csv line 2",
    "supplies.csv line 3",
    "supplies.csv line 4",
  ]);
});

it("refuses a spreadsheet in another encoding, before it loses a letter", async ({
  onTestFinished,
}) => {
  const { folder, run, staff } = await openImport(onTestFinished);
  const text = "email,name\njose@home.example,José Muñoz\n";
  for (const encoding of ["latin1", "utf16le"] as const) {
    await folder.write("older/accounts.csv", Buffer.from(text, encoding));
    await expect(run("accounts", "older")).rejects.toMatchObject({
      _tag: "TableUnreadable",
      message: expect.stringMatching(/accounts.csv.*UTF-8/u),
    });
    expect((await staff.call("accounts.list", listing)).items).toEqual([]);
  }
});

it("resolves a supply reference to a shelf hidden from staff", async ({ onTestFinished }) => {
  const { folder, run, ask } = await openImport(onTestFinished);
  await folder.write("shelves/shelves.csv", "id,name\ntop,Top\n");
  await folder.write("stored/supplies.csv", "name,left,fresh,shelfId\nTea,4,yes,top\n");
  expect(await run("shelves", "shelves")).toMatchObject({ new: ["top"] });
  expect(await run("supplies", "stored")).toMatchObject({ new: ["Tea"] });
  expect(
    await ask("data.get", {
      collection: "supplies",
      by: { key: { name: "Tea" } },
      language: null,
      include: ["shelf"],
      withPrivate: false,
    }),
  ).toMatchObject({ shelf: { name: "Top" } });
});

it("preserves both links in a cycle of shelves checked by the site", async ({ onTestFinished }) => {
  const { folder, run, ask } = await openImport(onTestFinished);
  await folder.write(
    "stairs/shelves.csv",
    "id,name,belowId\nfirst,First,third\nalone,Alone,\nthird,Third,first\n",
  );
  expect(await run("shelves", "stairs")).toMatchObject({ new: ["first", "alone", "third"] });
  expect(
    await ask("data.list", {
      collection: "shelves",
      language: null,
      include: ["below"],
      withPrivate: false,
      where: {},
      orderBy: [["name", "asc"]],
      limit: 10,
      cursor: null,
    }),
  ).toMatchObject({
    items: [
      { name: "Alone", below: null },
      { name: "First", below: { name: "Third" } },
      { name: "Third", below: { name: "First" } },
    ],
  });
});

it("asks the rule of the site about whom a row names, before it adds anybody", async ({
  onTestFinished,
}) => {
  const { folder, run, staff } = await openImport(onTestFinished);
  const swap = (helper: string) =>
    folder.write(
      "swaps/swaps.csv",
      `id,account,what,helperId\n1,uma@home.example,Beans,${helper}\n`,
    );
  const names = async () => {
    const { items } = await staff.call("accounts.list", { ...listing, where: {} });
    return items.map(({ email }) => email);
  };
  await swap("Uma@home.example");
  const { stderr } = await folder.pakshi("import", "swaps", "swaps", "--local");
  expect(stderr).toContain("swaps.csv line 2: Nobody helps themselves.");
  expect(await names()).not.toContain("uma@home.example");

  await swap("ravi@home.example");
  expect(await run("swaps", "swaps")).toMatchObject({ new: ["1"] });
  expect(await names()).toEqual(expect.arrayContaining(["uma@home.example", "ravi@home.example"]));
  // The rule sees the new owner of a record that is there.
  await folder.write(
    "swaps/swaps.csv",
    "id,account,what,helperId\n1,ravi@home.example,Beans,ravi@home.example\n",
  );
  const again = await folder.pakshi("import", "swaps", "swaps", "--local");
  expect(again.stderr).toContain("swaps.csv line 2: Nobody helps themselves.");
  expect(
    (await staff.call("records.list", { collection: "swaps", show: "all", ...listing })).items,
  ).toMatchObject([{ account: { email: "uma@home.example" } }]);
});

it("reports every spreadsheet error without saving even the valid rows", async ({
  onTestFinished,
}) => {
  const { folder, listStock } = await openImport(onTestFinished);
  await folder.write(
    "wrong/supplies.csv",
    [
      "name,left,colour,writerId,fresh",
      "Plums,many,,,yes",
      "Pears,-1,,,no",
      "Figs,2,,nobody,yes",
      "Plums,3,,,no",
      "Dates,4,,,yes",
    ].join("\n"),
  );
  const { code, stderr } = await folder.pakshi("import", "supplies", "wrong", "--local");
  expect(code).toBe(1);
  expect(stderr).toMatch(/supplies\.csv: .*column "colour"/u);
  expect(stderr).toMatch(/supplies\.csv line 2: left.*number/u);
  expect(stderr).toMatch(/supplies\.csv line 3: left.*below 0/u);
  expect(stderr).toMatch(/supplies\.csv line 4: writerId.*nobody.*authors/u);
  expect(stderr).toMatch(/supplies\.csv line 5: .*name.*line 2.*Plums/u);
  expect(await listStock()).toEqual([]);
});

it("refuses ambiguous or incomplete spreadsheet prices without dropping part of a cell", async ({
  onTestFinished,
}) => {
  const { folder, run, listStock } = await openImport(onTestFinished);
  await folder.write(
    "wrong/supplies.csv",
    [
      "name,left,fresh,abroad,price",
      'Dates,1,yes,"-50 EUR, 90 MUR",',
      "Limes,1,yes,EUR 50 MUR 90,",
      'Kiwis,1,yes,"50 EUR, 60 EUR, 90 MUR",',
      'Leeks,1,yes,"50 EUR, 90 MUR, free",',
      'Beets,1,yes,"1,250 EUR, 90 MUR",',
      'Onions,1,yes,"1.250 EUR, 90 MUR",',
      "Swedes,1,yes,,1.250",
    ].join("\n"),
  );
  await expect(run("supplies", "wrong")).rejects.toMatchObject({
    _tag: "MistakesFound",
    mistakes: expect.arrayContaining([
      ...[2, 3, 4, 5].map((line) =>
        expect.stringContaining(
          `supplies.csv line ${line}: abroad needs an amount for each of EUR and MUR`,
        ),
      ),
      'supplies.csv line 6: abroad "1,250 EUR, 90 MUR" can mean 1.250 or 1250.',
      'supplies.csv line 7: abroad "1.250 EUR, 90 MUR" can mean 1.250 or 1250.',
      'supplies.csv line 8: price "1.250" can mean 1.250 or 1250.',
      expect.stringMatching(/supplies\.csv: .*--number-locale de for 1\.250,5/u),
    ]),
  });
  expect(await listStock()).toEqual([]);
});

it("keeps a saved price until the format of the next file is known, for records and products", async ({
  onTestFinished,
}) => {
  const { folder, run, listStock, productsIn, runtime } = await openImport(onTestFinished);
  const write = (price: string) =>
    Promise.all([
      folder.write("sheet/supplies.csv", `name;left;fresh;price\nDates;1;yes;${price}\n`),
      folder.write("sheet/products.csv", `Product;Categories;Price\nKite;Toys;${price}\n`),
    ]);
  const prices = async () => {
    await runtime.settle();
    return [(await listStock())[0]?.values["price"], await productsIn("toys")];
  };
  const both = ["supplies", "shop/products"] as const;
  const saved = (units: number) => [
    { $money: [units, "EUR"] },
    { items: [{ variants: [{ price: { $money: [units, "EUR"] } }] }] },
  ];
  await write("12,50");
  for (const collection of both) await run(collection, "sheet", { publish: true });
  expect(await prices()).toMatchObject(saved(1250));

  await write("1.250");
  for (const collection of both)
    await expect(run(collection, "sheet", { publish: true })).rejects.toMatchObject({
      mistakes: expect.arrayContaining([
        expect.stringMatching(/line 2: [Pp]rice "1\.250" can mean 1\.250 or 1250\./u),
      ]),
    });
  expect(await prices()).toMatchObject(saved(1250));

  const preview = await folder.pakshi(
    "import",
    "supplies",
    "sheet",
    "--local",
    "--dry-run",
    "--number-locale",
    "de",
  );
  expect(preview.stdout).toContain('price "1.250" is 1250.00 EUR (line 2)');
  expect(await prices()).toMatchObject(saved(1250));
  for (const collection of both) {
    await run(collection, "sheet", { publish: true, numberLocale: "de" });
    expect(await run(collection, "sheet", { publish: true, numberLocale: "de" })).toMatchObject({
      new: [],
      changed: [],
    });
  }
  expect(await prices()).toMatchObject(saved(125_000));

  const wrong = await folder.pakshi(
    "import",
    "supplies",
    "sheet",
    "--local",
    "--number-locale",
    "?",
  );
  expect(wrong.code).not.toBe(0);
  expect(wrong.stderr + wrong.stdout).toContain("is no locale");
});

it("asks for an ID when no spreadsheet column identifies a visit", async ({ onTestFinished }) => {
  const { folder } = await openImport(onTestFinished);
  await folder.write("wrong/visits.csv", "day\n2027-01-01\n");
  const { stderr } = await folder.pakshi("import", "visits", "wrong", "--local");
  expect(stderr).toContain('Add a column "id"');
});

it("checks publication before applying a stock sheet with an unpriced product", async ({
  onTestFinished,
}) => {
  const { folder, run, staff, listContent } = await openImport(onTestFinished);
  const collection = "shop/products";
  await folder.write("knits/products.csv", "Product,SKU,Price,Stock\nMittens,MIT,10,4");
  await run(collection, "knits", { publish: true });
  await folder.write("knits/products.csv", "Product,SKU,Stock\nMittens,MIT,90\nNew hat,HAT-1,4");
  const preview = await run(collection, "knits", { publish: true, dryRun: true });
  expect(preview.published).toEqual([]);
  expect(await listContent(collection)).toMatchObject([{ title: "Mittens" }]);
  expect(preview.remarks.join(" ")).toContain("Write a price first.");
  const result = await folder.pakshi("import", collection, "knits", "--local", "--publish");
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("Write a price first.");
  const items = await listContent(collection);
  expect(items).toMatchObject([{ title: "Mittens" }]);
  const id = items.find((one) => one.title === "Mittens")?.id ?? "";
  const counts = await staff.call("stock.of", { products: [id] });
  expect(counts).toMatchObject([{ free: 4 }]);
  const history = await staff.call("stock.history", {
    variant: counts[0]?.variant ?? "",
    cursor: null,
  });
  expect(history.items).toMatchObject([{ by: "Import", units: 4 }]);
});

it("publishes the drafts of an earlier spreadsheet but keeps a colleague's changes private", async ({
  onTestFinished,
}) => {
  const { folder, run, runtime, staff, productsIn } = await openImport(onTestFinished);
  const collection = "shop/products";
  const write = (row: string) =>
    folder.write("winter/products.csv", "Product,SKU,Price,Categories\n" + row);
  await write("Gloves,GLV,12,Clothing");
  await run(collection, "winter", { publish: true });
  await write("Winter gloves,GLV,12,Winter");
  await run(collection, "winter");
  expect(await run(collection, "winter", { publish: true })).toMatchObject({
    published: ["Winter gloves"],
  });
  await runtime.settle();
  expect(await productsIn("winter")).toMatchObject({ items: [{ title: "Winter gloves" }] });
  const { items } = await staff.call("content.list", {
    collection,
    language: "en",
    show: "all",
    ...listing,
  });
  const id = items.find((one) => one.title === "Winter gloves")?.id ?? "";
  const { state } = await staff.call("content.open", { collection, id });
  await staff.call("content.save_draft", {
    collection,
    id,
    revision: state?.revision ?? null,
    language: "en",
    values: { tags: "private" },
    seo: null,
  });
  await write("Winter gloves,GLV,14,Winter");
  expect(await run(collection, "winter", { publish: true })).toMatchObject({ published: [] });
  expect(await productsIn("winter")).toMatchObject({
    items: [{ tags: [], variants: [{ price: { $money: [1400, "EUR"] } }] }],
  });
});

it("keeps both models when spaces fall in different key columns", async ({ onTestFinished }) => {
  const { folder, run, staff } = await openImport(onTestFinished);
  const table = (...rows: string[]) =>
    folder.write("catalog/models.csv", ["brand,model,stock", ...rows].join("\n"));
  const models = async () =>
    (await staff.call("records.list", { collection: "models", show: "all", ...listing })).items;
  await table("North Star,Lite,4");
  await run("models", "catalog");
  await table("North,Star Lite,7");
  await run("models", "catalog");
  const both = await models();
  expect(both.map(({ values }) => values)).toEqual(
    expect.arrayContaining([
      { brand: "North Star", model: "Lite", stock: 4 },
      { brand: "North", model: "Star Lite", stock: 7 },
    ]),
  );

  await table("North,Star Lite,9", "North Star,Lite,4");
  expect(await run("models", "catalog")).toMatchObject({ new: [], changed: ["models.csv line 2"] });
  expect(await run("models", "catalog")).toMatchObject({
    new: [],
    changed: [],
    same: { length: 2 },
  });
  const after = await models();
  expect(after).toHaveLength(2);
  for (const { id, values } of both) {
    const stock = values["brand"] === "North" ? 9 : 4;
    expect(after.find((row) => row.id === id)?.values).toEqual({ ...values, stock });
  }
});

it("recovers both models that share an ambiguous earlier key", async ({ onTestFinished }) => {
  const { folder, run, staff } = await openImport(onTestFinished);
  const models = async () =>
    (await staff.call("records.list", { collection: "models", show: "all", ...listing })).items;
  const repairs = async () =>
    (await staff.call("records.list", { collection: "repairs", show: "all", ...listing })).items;
  await folder.write(
    "catalog/models.csv",
    "id,brand,model,stock\nNorth Star Lite,North Star,Lite,4",
  );
  await run("models", "catalog");
  await folder.write("catalog/repairs.csv", "id,modelId\njob,North Star Lite");
  await run("repairs", "catalog");
  const [original] = await models();
  const [job] = await repairs();
  if (!original || !job) throw new Error("Missing original model or repair");

  await folder.write(
    "catalog/models.csv",
    ["brand,model,stock", "North,Star Lite,7", "North Star,Lite,5", "South,Pro,9"].join("\n"),
  );
  const refused = await folder.pakshi("import", "models", "catalog", "--local", "--json");
  expect(refused.code).toBe(1);
  const { error }: { error: { code: string; message: string } } = JSON.parse(refused.stdout);
  expect(error.code).toBe("MistakesFound");
  expect(error.message).toContain("models.csv line 2");
  expect(error.message).toContain("models.csv line 3");
  expect(error.message).not.toContain("models.csv line 4");
  expect(error.message).toMatch(/old ID.*only.*original row/u);
  expect(error.message).toMatch(/other matching row.*distinct ID/u);
  expect(error.message).toMatch(/only unaffected rows.*without an "id"/u);
  expect(await models()).toEqual([original]);

  await folder.write(
    "recovery/models.csv",
    [
      "id,brand,model,stock",
      "north-second,North,Star Lite,7",
      "North Star Lite,North Star,Lite,5",
    ].join("\n"),
  );
  await folder.write("catalog/models.csv", "brand,model,stock\nSouth,Pro,9");
  expect(await run("models", "recovery")).toMatchObject({
    new: ["north-second"],
    changed: ["North Star Lite"],
  });
  expect(await run("models", "catalog")).toMatchObject({ new: ["models.csv line 2"] });
  expect(await run("models", "recovery")).toMatchObject({
    new: [],
    changed: [],
    same: ["north-second", "North Star Lite"],
  });
  const after = await models();
  expect(after).toHaveLength(3);
  expect(after.find(({ id }) => id === original.id)?.values).toEqual({
    brand: "North Star",
    model: "Lite",
    stock: 5,
  });
  const second = after.find(({ values }) => values["brand"] === "North");
  if (!second) throw new Error("Missing second model");
  expect(second.values).toEqual({ brand: "North", model: "Star Lite", stock: 7 });

  await folder.write(
    "catalog/repairs.csv",
    "id,modelId\njob,North Star Lite\nsecond-job,north-second",
  );
  expect(await run("repairs", "catalog")).toMatchObject({ same: ["job"], new: ["second-job"] });
  const linked = await repairs();
  expect(linked.find(({ id }) => id === job.id)?.values["modelId"]).toBe(original.id);
  expect(linked.find(({ id }) => id !== job.id)?.values["modelId"]).toBe(second.id);
});

it("recovers an earlier loan in key order without printing the mixed-case owner's email", async ({
  onTestFinished,
}) => {
  const { folder, run, staff } = await openImport(onTestFinished);
  const loans = async () =>
    (await staff.call("records.list", { collection: "loans", show: "all", ...listing })).items;
  await folder.write(
    "earlier/loans.csv",
    "id,tool,account\nasha@home.example Drill,Drill,Asha@Home.example",
  );
  expect(await run("loans", "earlier")).toMatchObject({ new: ["loans.csv line 2"] });
  const [original] = await loans();
  if (!original) throw new Error("Missing loan");
  await folder.write(
    "mixed/loans.csv",
    "tool,account\nDrill,ASHA@home.example\nSaw,tom@home.example",
  );
  const refused = await folder.pakshi("import", "loans", "mixed", "--local");
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain("loans.csv line 2");
  expect(refused.stderr).toMatch(/account and tool.*order/u);
  expect(refused.stderr).toMatch(/lowercase.*account/iu);
  expect(refused.stderr).toMatch(/separate folder.*"id"/u);
  expect(refused.stdout + refused.stderr).not.toContain("@");
  expect(await loans()).toEqual([original]);

  await folder.write(
    "earlier/loans.csv",
    "id,tool,account\nasha@home.example Drill,Hand drill,ASHA@home.example",
  );
  const corrected = await folder.pakshi("import", "loans", "earlier", "--local", "--json");
  expect(corrected.code).toBe(0);
  expect(corrected.stdout + corrected.stderr).not.toContain("@");
  expect(JSON.parse(corrected.stdout)).toMatchObject({ changed: ["loans.csv line 2"], new: [] });
  await folder.write("new/loans.csv", "tool,account\nSaw,tom@home.example");
  await run("loans", "new");
  expect(await run("loans", "earlier")).toMatchObject({ same: ["loans.csv line 2"], new: [] });
  const after = await loans();
  expect(after).toHaveLength(2);
  expect(after.find((row) => row.id === original.id)).toMatchObject({
    title: "Hand drill",
    account: { email: "asha@home.example" },
  });
});

it("reports skipped and duplicate loan IDs by row without exposing the address in the ID", async ({
  onTestFinished,
}) => {
  const { folder, run, staff } = await openImport(onTestFinished);
  const row = "asha@home.example Drill,Drill,Asha@Home.example";
  const write = (...rows: string[]) =>
    folder.write("old/loans.csv", ["id,tool,account", ...rows].join("\n"));
  await write(row);
  await run("loans", "old");
  const {
    items: [loan],
  } = await staff.call("records.list", { collection: "loans", show: "all", ...listing });
  if (!loan) throw new Error("Missing loan");
  await staff.call("records.change", {
    collection: "loans",
    id: loan.id,
    version: loan.version,
    values: { tool: "Staff drill" },
  });
  const skipped = await folder.pakshi("import", "loans", "old", "--local");
  expect(skipped.code).toBe(0);
  expect(skipped.stdout + skipped.stderr).not.toContain("@");
  expect(skipped.stdout).toContain("loans.csv line 2");

  await write(row, row);
  const duplicate = await folder.pakshi("import", "loans", "old", "--local", "--json");
  expect(duplicate.code).toBe(1);
  expect(duplicate.stdout + duplicate.stderr).not.toContain("@");
  expect(JSON.parse(duplicate.stdout)).toMatchObject({
    error: {
      code: "MistakesFound",
      message: expect.stringMatching(/loans\.csv line 3.*id.*line 2/u),
    },
  });
});

it("explains how to reference a compound row and accepts its saved record ID", async ({
  onTestFinished,
}) => {
  const { folder, run, staff } = await openImport(onTestFinished);
  await folder.write("catalog/models.csv", "brand,model,stock\nNorth Star,Lite,4");
  await run("models", "catalog");
  const write = (id: string) => folder.write("catalog/repairs.csv", `id,modelId\njob,${id}`);
  await write("North Star Lite");
  await expect(run("repairs", "catalog")).rejects.toMatchObject({
    _tag: "MistakesFound",
    message: expect.stringMatching(/modelId.*models.*"id".*saved record ID/u),
  });
  const {
    items: [model],
  } = await staff.call("records.list", { collection: "models", show: "all", ...listing });
  if (!model) throw new Error("Missing model");
  await write(model.id);
  expect(await run("repairs", "catalog")).toMatchObject({ new: ["job"] });
  const repairs = await staff.call("records.list", {
    collection: "repairs",
    show: "all",
    ...listing,
  });
  expect(repairs.items).toMatchObject([{ values: { modelId: model.id } }]);
});
