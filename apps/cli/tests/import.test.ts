import { setTimeout as delay } from "node:timers/promises";

import { shopCollections, type SiteDefinition, siteFormat } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { runtimeWorker, startLocalRuntime } from "@repo/local";
import { createStaffClient } from "@repo/staff-client";
import { afterAll, beforeEach, expect, it } from "vitest";

import { openFolder } from "./run-command.ts";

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
    fees: { made: "single", fields: { price: { kind: "money", currency: "EUR" } } },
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

const heard: string[] = [];
const runtime = await startLocalRuntime({
  worker: await runtimeWorker(),
  address: "http://localhost:3000",
  site: async (request) => {
    const text = await request.text();
    heard.push(text);
    const { handler, input } = JSON.parse(text);
    if (handler === "check:shelves") return Response.json({ ok: input.entries.map(() => null) });
    if (handler === "check:swaps")
      return Response.json({
        ok: input.entries.map(({ entry }: { entry: { accountId: string; helperId: string } }) =>
          entry.accountId === entry.helperId ? { refused: "Nobody helps themselves." } : null,
        ),
      });
    if (handler !== "check:guides") return Response.json({ ok: null });
    const refuse = ({ entry }: { entry: { title: string } }) =>
      entry.title.startsWith("Secret") ? { refused: { title: "Not for visitors." } } : null;
    return Response.json({ ok: input.entries.map(refuse) });
  },
});
afterAll(() => runtime.stop());
await runtime.use(definition);
const staff = createStaffClient({ send: runtime.askAsStaff });

const listing = { search: null, where: {}, orderBy: [], limit: 100, cursor: null };
const listNews = async () =>
  (
    await staff.call("content.list", {
      collection: "news",
      language: "en",
      show: "all",
      ...listing,
    })
  ).items;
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
  const { ok }: { ok: Json } = JSON.parse(await answer.text());
  return ok;
}
const productsIn = (category: string) =>
  ask("shop.products.list", { category, search: null, limit: 25, cursor: null, language: "en" });
const findMoved = (path: string) => ask("data.find_moved", { path });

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

let folder: Awaited<ReturnType<typeof openFolder>>;
const writeEntry = (name: string, entry: { readonly [name: string]: Json }) =>
  folder.write(`${name}.json`, JSON.stringify(entry));
const run = async (...args: readonly string[]) => {
  const { stdout } = await folder.pakshi("import", ...args, "--local", "--json");
  return JSON.parse(stdout);
};
/** What `npm run dev` writes for the command. */
const letIn = async (door?: { readonly url: string; readonly key: string }) =>
  folder.write(
    ".pakshi/runtime.json",
    JSON.stringify(door ?? { url: runtime.url, key: await runtime.deployerKey() }),
  );
beforeEach(async () => {
  folder = await openFolder();
  await letIn();
  await folder.write("news/pictures/harbour.png", pixel);
  await writeEntry("authors/maria", { fields: { name: "Maria" } });
});

it("waits for a site that has only just started", async () => {
  await letIn({ url: "http://127.0.0.1:1", key: "of the one before" });
  const importing = run("authors", "authors");
  await delay(500);
  await letIn();
  expect(await importing).toMatchObject({ new: ["maria"] });
});

it("lists every mistake of every file, and imports nothing", async () => {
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
  const { stderr } = await folder.pakshi("import", "news", "news", "--publish", "--local");
  for (const mistake of [
    "one.json: titel isn't a field",
    "one.json: photo names ../secret.png, which isn't in the folder",
    'one.json: authorId names "nobody", which isn\'t in authors',
    "two.json: body has a <table> with a picture",
    "two.json: body names https://old.example/a.png",
    "two.json: photo is required",
    "two.json: In en: title is required",
    "two.json: publishedAt needs a time",
    "two.json: one.json has the old address /one.html as well",
  ])
    expect(stderr).toContain(mistake);
  expect(await listNews()).toEqual([]);
});

it("publishes what it imports with its own date, and leads old addresses to it", async () => {
  await writeEntry("news/storm", {
    fields: article("Storm over the harbour", {
      body: `<div><!-- a comment --><h1>Wind</h1>
        <p>It <b>blew</b> &amp; <a href="/2019/other.html">rained</a>.<br>All night.</p>
        <ul><li>One<ol><li>Two</li></ol></li></ul>
        <figure><img src="pictures/harbour.png" alt="Waves"><figcaption>Waves</figcaption></figure></div>`,
    }),
    publishedAt: "2019-05-04 09:30",
    oldAddresses: ["/2019/05/storm.html", "https://old.example/index.php?id=7"],
    translations: {
      fr: { fields: { title: "Tempête", body: "<p>Pluie.</p>" }, oldAddresses: ["/fr/7"] },
    },
  });
  expect(await run("authors", "authors", "--publish")).toMatchObject({ published: ["maria"] });
  expect(await run("news", "news")).toMatchObject({ new: ["storm"], published: [] });
  expect(await findMoved("/2019/05/storm.html")).toBeNull();
  expect(await run("news", "news", "--publish")).toMatchObject({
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
  const shown = await ask("data.get", {
    collection: "news",
    by: { id },
    language: "en",
    include: ["author"],
    withPrivate: false,
  });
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
    { type: "image", attrs: { image: { $image: { alt: "Waves" } } } },
    line(words("Waves")),
  ];
  expect(shown).toMatchObject({
    publishedAt: { $date: "2019-05-04T05:30:00.000Z" },
    author: { name: "Maria" },
    photo: { $image: { alt: "The harbour", width: 1 } },
    body: { $text: { document: { content } } },
  });
  await runtime.settle();
  expect(heard).toEqual([]);
});

it("leaves the old addresses alone that staff have added, changed or deleted", async () => {
  await run("authors", "authors", "--publish");
  const write = (name: string, title: string) =>
    writeEntry(`old/${name}`, { fields: article(title), oldAddresses: [`/${name}.html`] });
  await writeEntry("news/other", { fields: article("Other") });
  await run("news", "news");
  const other = { collection: "news", id: (await find("Other")).id, language: "en" };
  const save = (path: string, was: string | null = null) =>
    staff.call("old_addresses.save", { path, was, to: other });
  await save("/added.html");
  await folder.write("old/pictures/harbour.png", pixel);
  for (const name of ["added", "changed", "deleted", "same"]) await write(name, `First ${name}`);
  await run("news", "old", "--publish");
  await save("/changed.html", "/changed.html");
  await staff.call("old_addresses.delete", { path: "/deleted.html" });

  for (const name of ["added", "changed", "deleted", "same"]) await write(name, `Second ${name}`);
  await writeEntry("old/twin", { fields: article("Twin"), oldAddresses: ["/Same.html"] });
  const { changed, remarks } = await run("news", "old", "--publish");
  expect(changed).toEqual(["added", "changed", "deleted", "same"]);
  expect(remarks).toEqual([
    "twin.json: /Same.html is left out, because only the capitals tell it from /same.html in same.json.",
    "Staff lead the old address /added.html to something else, so it stays as it is.",
    "Staff lead the old address /changed.html to something else, so it stays as it is.",
    "Staff have deleted the old address /deleted.html, so it stays deleted.",
  ]);
  const { items } = await staff.call("old_addresses.list", {
    search: null,
    cursor: null,
    show: "staff",
  });
  expect(items.map(({ path }) => path).toSorted()).toEqual(["/added.html", "/changed.html"]);
  expect(await findMoved("/deleted.html")).toBeNull();
  expect(await findMoved("/same.html")).toBe("/en/news/first-same");
});

it("gives each entry its own address, and the one that a file names to that entry", async () => {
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
  expect(await run("news", "gales", "--publish")).toMatchObject({ published: { length: 60 } });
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
  expect(new Set(addresses).size).toBe(60);
});

it("names what a rule of the site refuses before it imports anything", async () => {
  await writeEntry("guides/tides", { fields: { title: "Tides" } });
  await writeEntry("guides/cave", { fields: { title: "Secret cave" } });
  await writeEntry("guides/hut", { fields: { title: "Secret hut" } });
  const { stderr } = await folder.pakshi("import", "guides", "guides", "--publish", "--local");
  for (const name of ["cave", "hut"])
    expect(stderr).toContain(`${name}.json: title is refused by the site: Not for visitors.`);
});

it("publishes a page after the one above it, also when they are far apart in the folder", async () => {
  await writeEntry("guides/a-crew", { fields: { title: "Crew", parentId: "z-boats" } });
  for (let number = 1; number <= 60; number += 1)
    await writeEntry(`guides/m-${number}`, { fields: { title: `Harbour ${number}` } });
  await writeEntry("guides/z-boats", { fields: { title: "Boats" } });
  expect((await run("guides", "guides", "--publish")).published).toHaveLength(62);
  const asked = { collection: "guides", language: "en", include: [], withPrivate: false };
  expect(await ask("data.get", { ...asked, by: { key: { slug: "boats/crew" } } })).toMatchObject({
    title: "Crew",
    url: { $path: "/boats/crew" },
  });
});

it("can run again: it corrects its own entries, and leaves those that staff have touched", async () => {
  await run("authors", "authors");
  const names = ["rewritten", "withdrawn", "deleted", "corrected", "untouched"];
  for (const name of names) await writeEntry(`news/${name}`, { fields: article(name) });
  expect(await run("news", "news", "--publish")).toMatchObject({ published: names.toSorted() });
  const before = await listNews();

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
  expect(await run("news", "news", "--publish", "--dry-run")).toMatchObject({ dryRun: true });
  expect(await run("news", "news", "--publish")).toMatchObject({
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
  expect(after).toHaveLength(before.length - 1);
  expect((await find("withdrawn")).published).toEqual([]);
});

it("doesn't lose what a translation leaves out of a list", async () => {
  const facts = [
    { year: 1904, what: "Founded" },
    { year: 1950, what: "Moved" },
  ];
  await writeEntry("front/texts", {
    fields: { headline: "Welcome", opens: "09:00", facts },
    translations: { fr: { fields: { headline: "Bienvenue", facts: [{ what: "Fondé" }] } } },
  });
  const { stderr } = await folder.pakshi("import", "front", "front", "--local");
  expect(stderr).toContain("In fr, facts has 1, and in en 2.");
});

it("fills in a single in all of its languages, until staff have changed it", async () => {
  const front = {
    fields: { headline: "Welcome", opens: "09:00", facts: [{ year: 1904, what: "Founded" }] },
    translations: { fr: { fields: { headline: "Bienvenue", facts: [{ what: "Fondé" }] } } },
  };
  await writeEntry("front/texts", front);
  expect(await run("front", "front", "--publish")).toMatchObject({ published: ["texts"] });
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
  expect(await run("front", "front", "--publish")).toMatchObject({ same: ["texts"] });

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
  expect(await run("front", "front", "--publish")).toMatchObject({ left: ["texts"] });
});

it("reads a decimal amount in a file and refuses an ambiguous thousands separator", async () => {
  const write = (price: string) => writeEntry("fees/texts", { fields: { price } });
  await write("96.00");
  await run("fees", "fees", "--publish");
  expect(
    await ask("data.get", {
      collection: "fees",
      by: { id: "fees" },
      language: "en",
      include: [],
      withPrivate: false,
    }),
  ).toMatchObject({ price: { $money: [9600, "EUR"] } });
  await write("96,000");
  const { stderr } = await folder.pakshi("import", "fees", "fees", "--local");
  expect(stderr).toContain("texts.json: price needs an amount in EUR");
});

const listStock = async () =>
  (await staff.call("records.list", { collection: "supplies", show: "all", ...listing })).items;

it("brings a spreadsheet in once, however often it is imported", async () => {
  await run("authors", "authors", "--publish");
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
  expect(known.get('Beans; "red"')?.values).toMatchObject({
    left: 12,
    price: { $money: [125_050, "EUR"] },
    abroad: { EUR: { $money: [180, "EUR"] }, MUR: { $money: [9000, "MUR"] } },
    fresh: true,
    writerId: expect.any(String),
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

it("approves records only if whoever imports them says so", async () => {
  await folder.write("sheets/quotes.csv", "words\nA gem\nSo kind\n");
  const countOnline = () => ask("data.count", { collection: "quotes", language: null, where: {} });
  expect(await run("quotes", "sheets")).toMatchObject({ new: ["A gem", "So kind"], published: [] });
  expect(await countOnline()).toBe(0);
  expect(await run("quotes", "sheets", "--publish")).toMatchObject({ published: { length: 2 } });
  expect(await countOnline()).toBe(2);
  expect(await run("quotes", "sheets", "--publish")).toMatchObject({ published: [] });
});

it("knows people by their addresses, and says how many can't sign in yet", async () => {
  const lines = ["email,name,city", "zoe@school.example,Zoe,", "Asha@Home.example,Asha Rao,Leeds"];
  await folder.write("sheets/accounts.csv", lines.join("\n"));
  expect(await run("accounts", "sheets")).toMatchObject({
    // An answer goes into logs, so it says no address.
    new: ["accounts.csv line 2", "accounts.csv line 3"],
  });
  const table = (...lines: string[]) =>
    folder.write("sheets/loans.csv", ["account,tool,helperId", ...lines].join("\n"));
  await table("ASHA@home.example,Drill,", "tom@home.example,Saw,asha@HOME.example");
  expect(await run("loans", "sheets")).toMatchObject({ new: { length: 2 }, uninvited: 2 });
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
  const [zoe] = (await staff.call("accounts.list", { ...listing, where: {} })).items.filter(
    ({ email }) => email === "zoe@school.example",
  );
  await staff.call("accounts.delete", { id: zoe?.id ?? "" });
  await folder.write("sheets/accounts.csv", "email,name\nzoe@school.example,Zoe Again\n");
  expect(await run("accounts", "sheets")).toMatchObject({ left: ["accounts.csv line 2"] });

  // With a number of its own, a row can go to somebody else.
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

  await table(
    "asha,Axe,",
    ",Rake,",
    "asha@home.example,Hoe,tom",
    "a@home.example,Fork,",
    "A@home.example,Fork,",
  );
  const { stderr } = await folder.pakshi("import", "loans", "sheets", "--local");
  for (const mistake of [
    "loans.csv line 2: account needs the email address",
    "loans.csv line 3: account needs the email address",
    "loans.csv line 4: helperId needs the email address",
    "loans.csv line 6: has the same account and tool as line 5",
  ])
    expect(stderr).toContain(mistake);
});

it("finds a product by its slug, or by the file that it came from", async () => {
  const mug = { title: "Blue mug", variants: [{ price: 12 }] };
  await folder.write("goods/mug-1.json", JSON.stringify({ fields: mug }));
  expect(await run("shop/products", "goods", "--publish")).toMatchObject({ published: ["mug-1"] });
  const rows = ["words,productId", "Heavy,blue-mug", "Light,mug-1"];
  await folder.write("said/opinions.csv", rows.join("\n"));
  expect(await run("opinions", "said")).toMatchObject({ new: ["Heavy", "Light"] });
  const { items } = await staff.call("records.list", {
    collection: "opinions",
    show: "all",
    ...listing,
  });
  const products = new Set(items.map(({ values }) => JSON.stringify(values["productId"])));
  expect([items.length, products.size]).toEqual([2, 1]);
});

it("brings products of a spreadsheet with their categories, stock and pictures", async () => {
  const rows = [
    "Product,Description,Categories,Option 1,Value 1,Price,Stock,SKU,Pictures,Supplier",
    "Red kite,<p>Flies <strong>high</strong>.</p>,Toys > Kites,Size,S,20,3,KITE-S,kite.png,Ali",
    "Red kite,,,Size,L,30,∞,KITE-L,,",
    "String,,Toys,,,4,10,STRING,,",
  ];
  await folder.write("toys/kite.png", pixel);
  await folder.write("toys/products.csv", rows.join("\n"));
  expect(await run("shop/products", "toys", "--dry-run")).toMatchObject({
    new: ["Red kite", "String"],
  });
  expect(await run("shop/products", "toys", "--publish")).toMatchObject({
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
  expect(await run("shop/products", "toys", "--publish")).toMatchObject({
    same: ["Red kite", "String"],
    published: [],
  });

  await folder.write("toys/products.csv", ["Product,Price", "Kite,cheap"].join("\n"));
  const { stderr } = await folder.pakshi("import", "shop/products", "toys", "--local");
  expect(stderr).toContain('products.csv line 2: has a price that isn\'t an amount: "cheap".');
});

it("gives a product its prices, and leaves alone what staff have changed since", async () => {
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
  await run("shop/products", "caps", "--publish");
  const { items } = await staff.call("content.list", {
    collection: "shop/products",
    language: "en",
    show: "all",
    ...listing,
  });
  const product = items.find(({ title }) => title === "Wool cap")?.id ?? "";
  const pricesNow = async () =>
    (await staff.call("shop.prices", { products: [product] })).toSorted(
      (one, other) => (one.price?.$money?.[0] ?? 0) - (other.price?.$money?.[0] ?? 0),
    );
  const euros = (amount: number) => ({ $money: [amount * 100, "EUR"] });
  const [small, large] = await pricesNow();
  expect([small, large]).toMatchObject([
    { price: euros(20), recommended: euros(30), isOnSale: true },
    { price: euros(22), recommended: null, isOnSale: true },
  ]);

  await staff.call("shop.set_prices", {
    changes: [
      {
        product,
        variant: large?.variant ?? "",
        price: { from: { $money: [2200, "EUR"] }, to: { $money: [2500, "EUR"] } },
      },
    ],
  });
  await write(18);
  await run("shop/products", "caps", "--publish");
  // The sizes are the same ones, so they keep their stock and stay in the carts.
  expect(await pricesNow()).toMatchObject([
    { variant: small?.variant, price: euros(18) },
    { variant: large?.variant, price: euros(25) },
  ]);

  await folder.write(
    "bare/bare.json",
    JSON.stringify({ fields: { title: "Bare", variants: [{}] } }),
  );
  const { stderr } = await folder.pakshi("import", "shop/products", "bare", "--publish", "--local");
  expect(stderr).toContain("variants.1.price is required.");
});

it("keeps the stock of each size when a corrected product comes again", async () => {
  const write = (title: string) =>
    folder.write(
      "caps/cap.json",
      JSON.stringify({
        fields: {
          title,
          variants: ["S", "L"].map((value) => ({
            options: [{ name: "Size", value }],
            price: 20,
          })),
        },
      }),
    );
  await write("Wool cap");
  await run("shop/products", "caps", "--publish");
  const { items } = await staff.call("content.list", {
    collection: "shop/products",
    language: "en",
    show: "all",
    ...listing,
  });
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

  await write("Warm wool cap");
  expect(await run("shop/products", "caps", "--publish")).toMatchObject({ changed: ["cap"] });
  expect(await stockNow()).toMatchObject([
    { size: "S", free: 4 },
    { size: "L", free: 7 },
  ]);
});

it("says once what is wrong in the same way in many rows", async () => {
  const rows = Array.from({ length: 12 }, (_, place) => `Tin ${place},1,yes,nowhere`);
  await folder.write("many/supplies.csv", ["name,left,fresh,shelfId", ...rows].join("\n"));
  const { stderr } = await folder.pakshi("import", "supplies", "many", "--local");
  expect(stderr).toContain(
    'shelfId names what isn\'t in shelves: "nowhere". That is so 12 times. The first are supplies.csv line 2, supplies.csv line 3, supplies.csv line 4. Import shelves first.',
  );
  expect(stderr).not.toContain("line 5");
});

it("refuses a spreadsheet in another encoding, before it loses a letter", async () => {
  const text = "email,name\njose@home.example,José Muñoz\n";
  for (const encoding of ["latin1", "utf16le"] as const) {
    await folder.write("older/accounts.csv", Buffer.from(text, encoding));
    const { stderr } = await folder.pakshi("import", "accounts", "older", "--local");
    expect(stderr).toContain(
      'accounts.csv isn\'t written in UTF-8, so its letters would be lost. Save it as "CSV UTF-8"',
    );
  }
});

it("finds what a row points at, also where staff don't see it", async () => {
  await folder.write("shelves/shelves.csv", "id,name\ntop,Top\n");
  await folder.write("stored/supplies.csv", "name,left,fresh,shelfId\nTea,4,yes,top\n");
  expect(await run("shelves", "shelves")).toMatchObject({ new: ["top"] });
  expect(await run("supplies", "stored")).toMatchObject({ new: ["Tea"] });
});

it("saves rows that point at each other together, also when the site has a rule about each", async () => {
  await folder.write(
    "stairs/shelves.csv",
    "id,name,belowId\nfirst,First,third\nalone,Alone,\nthird,Third,first\n",
  );
  expect(await run("shelves", "stairs")).toMatchObject({ new: ["first", "alone", "third"] });
});

it("asks the rule of the site about whom a row names, before it adds anybody", async () => {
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
});

it("names the line of every mistake in a spreadsheet, and saves nothing", async () => {
  const before = await listStock();
  await folder.write(
    "wrong/supplies.csv",
    [
      "name,left,colour,writerId,abroad,price",
      "Plums,many,,,",
      "Pears,-1,,,",
      "Figs,2,,nobody,",
      "Plums,3,,,",
      // A cell is a price only if all of it is one, or a part of it would be lost.
      'Dates,1,,,"-50 EUR, 90 MUR"',
      "Limes,1,,,EUR 50 MUR 90",
      'Kiwis,1,,,"50 EUR, 60 EUR, 90 MUR"',
      'Leeks,1,,,"50 EUR, 90 MUR, free"',
      'Beets,1,,,"1,250 EUR, 90 MUR"',
      // Three decimals are thousands, and not a price that is a thousand times smaller.
      'Onions,1,,,"1.250 EUR, 90 MUR"',
      "Swedes,1,,,,1.250",
      "",
    ].join("\n"),
  );
  const { stderr } = await folder.pakshi("import", "supplies", "wrong", "--local");
  for (const mistake of [
    'supplies.csv: has a column "colour"',
    "supplies.csv line 2: left needs a number",
    "supplies.csv line 3: left can't be below 0",
    'supplies.csv line 4: writerId names "nobody", which isn\'t in authors',
    'supplies.csv line 5: has the same name as line 2: "Plums"',
    ...[6, 7, 8, 9, 10, 11].map(
      (line) => `supplies.csv line ${line}: abroad needs an amount for each of EUR and MUR`,
    ),
    "or 25 EUR, 25 MUR in a spreadsheet",
    "supplies.csv line 12: price needs an amount in EUR",
  ])
    expect(stderr).toContain(mistake);
  expect(await listStock()).toEqual(before);

  await folder.write("wrong/visits.csv", "day\n2027-01-01\n");
  const { stderr: why } = await folder.pakshi("import", "visits", "wrong", "--local");
  expect(why).toContain('Add a column "id"');
});

it("checks publication before applying a stock sheet with an unpriced product", async () => {
  const collection = "shop/products";
  await folder.write("knits/products.csv", "Product,SKU,Price,Stock\nMittens,MIT,10,4");
  await run(collection, "knits", "--publish");
  await folder.write("knits/products.csv", "Product,SKU,Stock\nMittens,MIT,90\nNew hat,HAT-1,4");
  const preview = await run(collection, "knits", "--publish", "--dry-run");
  expect(preview.published).toEqual([]);
  expect(preview.remarks.join(" ")).toContain("Write a price first.");
  const result = await folder.pakshi("import", collection, "knits", "--local", "--publish");
  expect(result.stderr).toContain("Write a price first.");
  const { items } = await staff.call("content.list", {
    collection,
    language: "en",
    show: "all",
    ...listing,
  });
  const id = items.find((one) => one.title === "Mittens")?.id ?? "";
  const counts = await staff.call("stock.of", { products: [id] });
  expect(counts).toMatchObject([{ free: 4 }]);
  const history = await staff.call("stock.history", {
    variant: counts[0]?.variant ?? "",
    cursor: null,
  });
  expect(history.items).toMatchObject([{ by: "Import", units: 4 }]);
});

it("publishes the drafts of an earlier spreadsheet but keeps a colleague's changes private", async () => {
  const collection = "shop/products";
  const write = (row: string) =>
    folder.write("winter/products.csv", "Product,SKU,Price,Categories\n" + row);
  await write("Gloves,GLV,12,Clothing");
  await run(collection, "winter", "--publish");
  await write("Winter gloves,GLV,12,Winter");
  await run(collection, "winter");
  expect(await run(collection, "winter", "--publish")).toMatchObject({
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
  expect(await run(collection, "winter", "--publish")).toMatchObject({ published: [] });
  expect(await productsIn("winter")).toMatchObject({
    items: [{ tags: [], variants: [{ price: { $money: [1400, "EUR"] } }] }],
  });
});

it("keeps both models when spaces fall in different key columns", async () => {
  const table = (...rows: string[]) =>
    folder.write("catalog/models.csv", ["brand,model,stock", ...rows].join("\n"));
  const models = async () =>
    (
      await staff.call("records.list", { collection: "models", show: "all", ...listing })
    ).items.filter(({ values }) => values["brand"] === "North" || values["brand"] === "North Star");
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

it("requires an explicit id before changing a row with an ambiguous earlier key", async () => {
  const write = (text: string) => folder.write("catalog/models.csv", text);
  await write("id,brand,model,stock\nWest Star,West,Star,5");
  await run("models", "catalog");
  await folder.write("catalog/repairs.csv", "id,modelId\njob,West Star");
  expect(await run("repairs", "catalog")).toMatchObject({ new: ["job"] });
  await write("brand,model,stock\nWest,Star,6");
  expect(await run("models", "catalog")).toMatchObject({
    error: { code: "MistakesFound", message: expect.stringMatching(/models.csv line 2.*id/u) },
  });
  const models = async () =>
    (await staff.call("records.list", { collection: "models", show: "all", ...listing })).items;
  const original = (await models()).find(({ values }) => values["brand"] === "West");
  if (!original) throw new Error("The original model was lost");
  expect(original.values["stock"]).toBe(5);
  await write("id,brand,model,stock\nWest Star,West,Star,6");
  expect(await run("models", "catalog")).toMatchObject({ changed: ["West Star"] });
  expect((await models()).find(({ id }) => id === original.id)?.values["stock"]).toBe(6);
  const repairs = await staff.call("records.list", {
    collection: "repairs",
    show: "all",
    ...listing,
  });
  expect(repairs.items).toMatchObject([{ values: { modelId: original.id } }]);
});
