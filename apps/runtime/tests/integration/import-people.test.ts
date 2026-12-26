import { staffCallPath } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import { expect, it, vi } from "vitest";

import { rows } from "../support/database.ts";
import {
  askAsSite,
  handlersSeen,
  onSite,
  openSite,
  readEmails,
  settle,
  siteOf,
  studioAddress,
} from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const shop = siteOf({
  accounts: {
    join: "anyone",
    signInWith: ["email"],
    fields: { voice: { kind: "text" }, city: { kind: "text", optional: true } },
  },
  collections: {
    reviews: {
      made: "records",
      owned: true,
      whenAccountDeleted: "delete",
      moderated: true,
      unique: [["accountId", "seed"]],
      fields: { seed: { kind: "text" }, helperId: { kind: "account", optional: true } },
    },
  },
  handlers: {
    events: ["account.created", "account.joined"].map((event) => ({ event, name: "Greet" })),
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
});
const run = crypto.randomUUID();
const row = (values: Readonly<Record<string, Json>>) => [
  { language: "en", values, seo: { title: null, description: null }, oldPaths: [] },
];

async function openImport() {
  await openSite(shop);
  const deployer = await openDeployer(studioAddress);
  return async (call: string, input: Json) => {
    const answer = await deployer.post(`/deploy${staffCallPath}`, JSON.stringify({ call, input }));
    return (await answer.json<{ ok: Json }>()).ok;
  };
}
const read = async (call: string, input: Json, session: string | null = null) =>
  (await (await askAsSite(call, input, null, session)).json<{ ok: Json }>()).ok;

it("brings people in with what is theirs, and tells nobody before they sign in", async () => {
  const ask = await openImport();
  const person = { email: "asha@home.example", name: "Asha Rao", city: "Leeds" };
  const saved = await ask("import.save", {
    run,
    collection: "accounts",
    entries: [{ entry: { id: "asha", languages: row(person) }, source: "1" }],
  });
  expect(saved).toEqual([null]);
  const reviews = [
    { id: "beans", account: "asha@home.example", languages: row({ seed: "Beans" }) },
    // The site doesn't know Tom, and he helped with this one.
    {
      id: "peas",
      account: "tom@home.example",
      languages: row({ seed: "Peas", helperId: "asha@home.example" }),
    },
  ];
  const checked = await ask("import.check", {
    collection: "reviews",
    entries: reviews,
    files: [],
    publish: true,
  });
  expect(checked).toMatchObject([{ problems: [] }, { problems: [] }]);
  // Only looking adds nobody.
  expect(await rows("SELECT email FROM accounts")).toEqual([{ email: "asha@home.example" }]);
  await ask("import.save", {
    run,
    collection: "reviews",
    entries: reviews.map((entry) => ({ entry, source: "1" })),
  });
  await ask("import.publish", {
    run,
    collection: "reviews",
    entries: [{ id: "beans", languages: ["en"], publishedAt: null }],
  });
  await settle();
  expect(await handlersSeen()).toEqual([]);
  expect(await readEmails()).toEqual([]);

  const jar = new Map<string, string>();
  const visit = async (path: string, form: Record<string, string>) => {
    const Cookie = [...jar].map((pair) => pair.join("=")).join("; ");
    const answer = await onSite(`/pakshi${path}`, {
      method: "POST",
      headers: { Cookie, Origin: "https://site.example" },
      redirect: "manual",
      body: new URLSearchParams(form),
    });
    for (const cookie of answer.headers.getSetCookie()) {
      const [name = "", value = ""] = cookie.split(";")[0]?.split("=") ?? [];
      jar.set(name, value);
    }
    return answer;
  };
  const about = { email: "asha@home.example", returnTo: "/" };
  await visit("/sign-in", about);
  const code = await vi.waitFor(async () => {
    await settle();
    const [email] = await readEmails();
    const found = /\d{4} \d{4}/u.exec(email?.text ?? "")?.[0];
    if (!found) throw new Error("There is no code yet.");
    return found;
  });
  await visit("/sign-in/code", { ...about, code });
  // The file didn't say what the site needs to know.
  await visit("/sign-in/details", { returnTo: "/", "field.voice": "Alto" });
  await settle();
  const session = jar.get("__Host-pakshi-session") ?? "";
  const mine = {
    collection: "reviews",
    language: null,
    include: [],
    withPrivate: false,
    latest: true,
    where: {},
    orderBy: [],
    limit: 10,
    cursor: null,
  };
  expect(await read("accounts.current", {}, session)).toMatchObject({ ...person, voice: "Alto" });
  expect(await read("data.list", mine, session)).toMatchObject({
    items: [{ id: "beans", moderation: { state: "approved", isOnline: true } }],
  });
  expect(await handlersSeen()).toEqual([
    "event:account.created:Greet",
    "event:account.joined:Greet",
  ]);
});
