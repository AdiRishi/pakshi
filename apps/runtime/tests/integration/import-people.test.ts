import { staffCallPath } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import { expect, it, vi } from "vitest";

import { rows } from "../support/database.ts";
import {
  askAsSite,
  handlersSeen,
  openAsOwner,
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
    required: ["name", "phone"],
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

async function openImport(definition = shop) {
  await openSite(definition);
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
  await visit("/sign-in/details", {
    returnTo: "/",
    "field.voice": "Alto",
    "field.phone": "+442079460958",
  });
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
  expect(await read("accounts.current", {}, session)).toMatchObject({
    ...person,
    voice: "Alto",
    phone: "+442079460958",
  });
  expect(await read("data.list", mine, session)).toMatchObject({
    items: [{ id: "beans", moderation: { state: "approved", isOnline: true } }],
  });
  expect(await handlersSeen()).toEqual([
    "event:account.created:Greet",
    "event:account.joined:Greet",
  ]);
});

const club = siteOf({
  accounts: {
    join: "invited",
    required: ["name"],
    signInWith: ["email"],
    fields: {
      city: { kind: "text" },
      familyId: { kind: "reference", to: "families", optional: true, visitor: "read" },
    },
  },
  collections: {
    families: { made: "records", fields: { door: { kind: "text" } } },
    loans: {
      made: "records",
      owned: true,
      whenAccountDeleted: "delete",
      fields: {
        tool: { kind: "text" },
        helperId: { kind: "account", optional: true },
      },
    },
    keys: {
      made: "records",
      owned: true,
      whenAccountDeleted: "keep",
      fields: { door: { kind: "text" } },
    },
    cards: {
      made: "records",
      owned: true,
      whenAccountDeleted: "delete",
      unique: [["accountId"]],
      fields: { number: { kind: "text" } },
    },
    seats: {
      made: "records",
      owned: true,
      whenAccountDeleted: "delete",
      capacity: [{ max: 2, per: ["accountId"] }],
      fields: { row: { kind: "text" }, guestId: { kind: "account", optional: true } },
    },
  },
});
const old = "asha@old.example";

/** Imports rows, each with its ID, whose it is and its values. Another text of them is another source. */
async function openClub() {
  const ask = await openImport(club);
  const olga = await openAsOwner();
  const save = (
    collection: string,
    ...all: readonly (readonly [string, string, Record<string, string>])[]
  ) =>
    ask("import.save", {
      run,
      collection,
      entries: all.map(([id, account, values]) => ({
        entry: { id, account, languages: row(values) },
        source: JSON.stringify([account, values]),
      })),
    });
  const owners = (collection: string) =>
    rows(`SELECT r.id, a.email FROM records_${collection} r JOIN accounts a ON a.id = r.account_id
      ORDER BY r.id`);
  const people = async () =>
    (await rows("SELECT email FROM accounts ORDER BY email")).map(({ email }) => email);
  const idOf = async (email: string) => {
    const [found] = await rows(`SELECT id FROM accounts WHERE email = '${email}'`);
    return String(found?.["id"]);
  };
  return { ask, olga, save, owners, people, idOf };
}

it("brings 500 people in with one request", async () => {
  const ask = await openImport(club);
  const entries = Array.from({ length: 500 }, (_, place) => ({
    entry: { id: `p${place}`, languages: row({ email: `p${place}@home.example`, name: "One" }) },
    source: "1",
  }));
  const saved = await ask("import.save", { run, collection: "accounts", entries });
  expect(saved).toEqual(entries.map(() => null));
  expect(await rows("SELECT count(*) AS count FROM accounts")).toEqual([{ count: 500 }]);
});

it("finds somebody by a row or an address from before, and never makes them twice", async () => {
  const { olga, save, owners, people } = await openClub();
  await save("loans", ["1", old, { tool: "Drill" }]);
  const move = async (email: string) => {
    const [found] = await rows(`SELECT id, version FROM accounts WHERE email = '${old}'`);
    const { id, version } = { id: String(found?.["id"]), version: String(found?.["version"]) };
    await olga.call("accounts.change", { id, version, values: { email } });
  };
  await move("asha@new.example");
  await save("loans", ["1", old, { tool: "Big drill" }], ["2", old, { tool: "Saw" }]);
  const hers = [
    { id: "1", email: "asha@new.example" },
    { id: "2", email: "asha@new.example" },
  ];
  expect(await owners("loans")).toEqual(hers);
  expect(await people()).toEqual(["asha@new.example"]);

  // Somebody else has that address by now. What was hers stays hers.
  await olga.call("accounts.create", {
    person: { email: old, name: "Ben", city: "Leeds" },
    invite: false,
  });
  await save("loans", ["1", old, { tool: "Small drill" }]);
  expect(await owners("loans")).toEqual(hers);

  // With two who had it before, only the file can say whom it means.
  await move("ben@new.example");
  expect(await save("loans", ["3", old, { tool: "Rope" }])).toMatchObject([
    { message: expect.stringContaining(`had the address ${old} before`) },
  ]);
});

it("brings nobody back who was erased, when their row in another file changes", async () => {
  const { olga, save, people, idOf } = await openClub();
  const helped = (tool: string) => ["1", "tom@home.example", { tool, helperId: old }] as const;
  await save("loans", helped("Drill"));
  await olga.call("accounts.delete", { id: await idOf(old) });
  expect(await save("loans", helped("Big drill"))).toEqual([null]);
  expect(await people()).toEqual(["tom@home.example"]);
  expect(await rows('SELECT "tool:text" AS tool FROM records_loans')).toEqual([
    { tool: "Big drill" },
  ]);
});

it("leaves a record with its owner if the file has no column for them", async () => {
  const { ask, save } = await openClub();
  const saveKey = (account: { account?: string | null }, door: string) =>
    ask("import.save", {
      run,
      collection: "keys",
      entries: [{ entry: { id: "1", languages: row({ door }), ...account }, source: door }],
    });
  const owner = () =>
    rows("SELECT a.email FROM records_keys r LEFT JOIN accounts a ON a.id = r.account_id");
  await save("keys", ["1", old, { door: "Front" }]);
  expect(await saveKey({}, "Back")).toEqual([null]);
  expect(await owner()).toEqual([{ email: old }]);
  // An empty cell says that it is nobody's.
  expect(await saveKey({ account: null }, "Side")).toEqual([null]);
  expect(await owner()).toEqual([{ email: null }]);
});

it("corrects the address of a row, and refuses it once they have signed in with the old one", async () => {
  const { ask, people } = await openClub();
  const savePerson = (email: string) =>
    ask("import.save", {
      run,
      collection: "accounts",
      entries: [{ entry: { id: "7", languages: row({ email, city: "Leeds" }) }, source: email }],
    });
  await savePerson("asah@home.example");
  expect(await savePerson("asha@home.example")).toEqual([null]);
  // The first file again, which is older than what they have.
  expect(await savePerson("asah@home.example")).toEqual([null]);
  expect(await people()).toEqual(["asha@home.example"]);

  await rows("UPDATE accounts SET email_proven = 1, may_sign_in = 1");
  expect(await savePerson("other@home.example")).toMatchObject([{ isStaffs: false }]);
  expect(await people()).toEqual(["asha@home.example"]);
});

it("puts nobody back into a family that staff took them out of, when their row is corrected", async () => {
  const { ask, olga } = await openClub();
  const savePerson = (id: string, city: string) =>
    ask("import.save", {
      run,
      collection: "accounts",
      entries: [
        { entry: { id, languages: row({ email: old, city, familyId: "rao" }) }, source: city },
      ],
    });
  await ask("import.save", {
    run,
    collection: "families",
    entries: [{ entry: { id: "rao", languages: row({ door: "4" }) }, source: "1" }],
  });
  const read = async () => {
    const [found] = await rows("SELECT id, version, fields FROM accounts");
    const { "family_id:reference:families": family = null } = JSON.parse(String(found?.["fields"]));
    return { id: String(found?.["id"]), version: String(found?.["version"]), family };
  };
  await savePerson("7", "Leeds");
  const { id, version, family } = await read();
  expect(family).toBe("rao");
  await olga.call("accounts.change", { id, version, values: { familyId: null } });
  expect(await savePerson("7", "York")).toEqual([null]);
  // Without an ID for each row, a corrected address makes another row about the same person.
  expect(await savePerson("8", "York")).toEqual([null]);
  expect(await read()).toMatchObject({ id, family: null });
});

it("checks the rules of a person when a row goes to them", async () => {
  const { ask, save, owners } = await openClub();
  const [asha, ben] = ["asha@home.example", "ben@home.example"];
  await save("cards", ["1", asha, { number: "1" }], ["2", ben, { number: "2" }]);
  expect(await save("cards", ["1", ben, { number: "1" }])).not.toEqual([null]);
  await save("cards", ["1", ben, { number: "1" }], ["2", asha, { number: "2" }]);
  const seat = (id: string, who: string) => [id, who, { row: id }] as const;
  await save("seats", seat("a", asha), seat("b", asha), seat("c", ben));
  // Also before anything is saved, and with somebody else in the row whom nobody knows yet.
  const guest = { row: "c", guestId: "eve@home.example" };
  const checked = await ask("import.check", {
    collection: "seats",
    entries: [{ id: "c", account: asha, languages: row(guest) }],
    files: [],
    publish: false,
  });
  expect(checked).toMatchObject([
    { problems: [{ text: expect.stringContaining("enough room") }], missing: [] },
  ]);
  expect(await save("seats", ["c", asha, guest])).not.toEqual([null]);
  expect(await owners("cards")).toEqual([
    { id: "1", email: ben },
    { id: "2", email: asha },
  ]);
  expect(await owners("seats")).toEqual([
    { id: "a", email: asha },
    { id: "b", email: asha },
    { id: "c", email: ben },
  ]);
});

it("invites somebody who came in without a required field", async () => {
  const { olga, save, idOf } = await openClub();
  await save("loans", ["1", old, { tool: "Drill" }]);
  await olga.call("accounts.invite", { id: await idOf(old) });
  await settle();
  expect(await readEmails()).toMatchObject([{ to: old }]);
});
