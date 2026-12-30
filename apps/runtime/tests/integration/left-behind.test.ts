import type { Fields, SiteDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { env, exports } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { advanceTo, askAsSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const optional = true;
const siteWith = (own: Fields, accounts: SiteDefinition["accounts"]) =>
  siteOf({
    collections: {
      pages: { made: "content", fields: { title: { kind: "text" }, ...own } },
      visits: { made: "records", fields: { name: { kind: "text" }, ...own } },
    },
    ...(accounts && { accounts }),
  });

const askWithFile = async (call: string, input: Json, name: string) => {
  const body = new FormData();
  const asker = { visitor: null, extension: null, run: null, pressedBy: null, actor: "business" };
  body.set("call", JSON.stringify({ call, input, ...asker }));
  body.set("0", new File([name], `${name}.txt`, { type: "text/plain" }));
  const site = exports.default({ props: { door: "site", release: 1 } });
  return (await site.fetch(new Request("https://runtime/call", { method: "POST", body }))).json();
};
const day = 86_400_000;

it("keeps removed fields for rollback and deletes their private files after backups expire", async () => {
  const { get, post } = await openDeployer();
  const next = siteWith({}, undefined);
  const leftBehind = async () => (await post("/deploy/left-behind", JSON.stringify(next))).json();
  expect(await leftBehind()).toMatchObject({ values: [] });

  const scan = { kind: "file", optional } as const;
  const mobile = { kind: "text", optional } as const;
  const original = siteWith(
    { scan },
    { join: "anyone", signInWith: ["email"], fields: { mobile, scan } },
  );
  const first = await openSite(original);
  const file = { $file: 0 };
  const person = { email: "asha@home.example", mobile: "123 456", scan: file };
  expect(await askWithFile("accounts.add", { person, invite: null }, "passport")).toMatchObject({
    ok: { mobile: "123 456" },
  });
  const visit = { name: "Asha", scan: file };
  const change = { change: "create", collection: "visits", id: "a", values: visit };
  expect(await askWithFile("data.write", { changes: [change] }, "letter")).toMatchObject({
    ok: [{ name: "Asha" }],
  });
  const olga = await openAsOwner();
  const page = { collection: "pages", id: "about" };
  const draft = { ...page, language: "en", seo: null, revision: null };
  const { revision } = await olga.call(
    "content.save_draft",
    { ...draft, values: { title: "About", scan: file } },
    { files: [new File(["plan"], "plan.txt", { type: "text/plain" })] },
  );
  await olga.call("content.publish", { ...page, languages: ["en"], revision });

  expect(await leftBehind()).toMatchObject({
    values: [
      { place: "pages.scan", entries: 1, isInside: false },
      { place: "visits.scan", entries: 1, isInside: false },
      { place: "accounts.mobile", entries: 1, isInside: false },
      { place: "accounts.scan", entries: 1, isInside: false },
    ],
  });
  await openSite(next);
  const deployed = Date.now();
  const account = async (release: number) =>
    (await askAsSite("accounts.get", { by: { email: person.email } }, null, null, release)).json();
  const files = async () => (await get("/deploy/backup/files")).json();
  const contents = async () => {
    const { objects } = await env.FILES.list({ prefix: "files/" });
    const texts: string[] = [];
    for (const { key } of objects) {
      const object = await env.FILES.get(key);
      assert.isNotNull(object);
      texts.push(await object.text());
    }
    return texts.toSorted();
  };
  await advanceTo(deployed + 29 * day);
  expect(await account(first)).toMatchObject({
    ok: { mobile: "123 456", scan: { $stored: { name: "passport.txt" } } },
  });
  expect(await files()).toHaveLength(3);
  expect(await contents()).toEqual(["letter", "passport", "plan"]);

  await advanceTo(deployed + 33 * day);
  expect(await files()).toHaveLength(1);
  expect(await contents()).toEqual(["letter", "passport", "plan"]);
  const restored = await openSite(original);
  expect(await account(restored)).toMatchObject({ ok: { mobile: null, scan: null } });
  const ravi = await openAsOwner("Ravi");
  expect(await ravi.call("records.open", { collection: "visits", id: "a" })).toMatchObject({
    record: { values: { name: "Asha", scan: null } },
  });
  expect(await ravi.call("content.open", page)).toMatchObject({
    languages: [{ values: { title: "About", scan: null } }],
  });
  const unused = await ravi.call("media.list", {
    search: null,
    kind: "all",
    show: "unused",
    orderBy: "largest",
    limit: 10,
    cursor: null,
  });
  expect(unused.items).toMatchObject([{ name: "plan.txt" }]);
  await advanceTo(deployed + 42 * day);
  expect(await contents()).toEqual(["plan"]);
});

it("clears a retired version title after 30 days unless another field keeps the text", async () => {
  const text = { kind: "text", translated: true } as const;
  const retained = { heading: text, credit: { kind: "text", optional } } as const;
  const articles = (fields: Fields) =>
    siteOf({ languages: ["en", "fr"], collections: { articles: { made: "content", fields } } });
  await openSite(articles({ title: text, ...retained }));
  const olga = await openAsOwner();
  const article = { collection: "articles", id: "festival" };
  const english = await olga.call("content.save_draft", {
    ...article,
    language: "en",
    values: { title: "Summer festival", heading: "What's on", credit: null },
    seo: null,
    revision: null,
  });
  const published = await olga.call("content.publish", {
    ...article,
    languages: ["en"],
    revision: english.revision,
  });
  const french = await olga.call("content.save_draft", {
    ...article,
    language: "fr",
    values: { title: "Festival d'été", heading: "Festival d'été" },
    seo: null,
    revision: published.revision,
  });
  await olga.call("content.publish", { ...article, languages: ["fr"], revision: french.revision });

  await openSite(articles(retained));
  const deployed = Date.now();
  await advanceTo(deployed + 29 * day);
  const ravi = await openAsOwner("Ravi");
  expect(await ravi.call("content.versions", article)).toMatchObject([
    { languages: ["fr"], title: "Festival d'été" },
    { languages: ["en"], title: "Summer festival" },
  ]);

  await advanceTo(deployed + 33 * day);
  const asha = await openAsOwner("Asha");
  expect(await asha.call("content.versions", article)).toMatchObject([
    { languages: ["fr"], title: "Festival d'été" },
    { languages: ["en"], title: "" },
  ]);
  expect(await asha.call("content.open_version", { ...article, number: 2 })).toMatchObject({
    languages: [
      { language: "en", values: { heading: "What's on" } },
      { language: "fr", values: { heading: "Festival d'été" } },
    ],
  });
});
