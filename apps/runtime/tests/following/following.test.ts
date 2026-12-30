import type { SiteDefinition } from "@repo/definition";
import { sha256 } from "@repo/definition/values";
import type { Json } from "@repo/definition/wire";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { rows } from "../support/database.ts";
import { handlersSeen, onSite, openAsOwner, siteOf, withApp } from "../support/studio.ts";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2040-01-01T00:00:00Z") }));
afterEach(() => vi.useRealTimers());
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

const withPlaces = (name: string, more: Partial<SiteDefinition> = {}) =>
  siteOf({
    collections: { [name]: { made: "records", fields: { name: { kind: "text" } } } },
    ...more,
  });

/** What the owner's tool does: the site's binding leads to this from now on. */
const deployWith = async (site: {
  readonly definitions: readonly SiteDefinition[];
  readonly hold?: boolean;
  readonly older?: number;
}) => {
  await env.SITE.fetch("https://site/deploy", { method: "POST", body: JSON.stringify(site) });
};
const deploy = (...definitions: readonly SiteDefinition[]) => deployWith({ definitions });

const object = () => env.OBJECT.get(env.OBJECT.idFromName("site"));
/** Nobody comes. Only the object's own alarm rings. */
async function rest(minutes: number) {
  const until = Date.now() + minutes * 60_000;
  while (Date.now() < until) {
    const next = await runInDurableObject(object(), (_, { storage }) => storage.getAlarm());
    if (next === null || next > until) break;
    vi.setSystemTime(Math.max(next, Date.now()));
    await runDurableObjectAlarm(object());
  }
  vi.setSystemTime(until);
}
const startAgain = () =>
  runInDurableObject(object(), (_, state) => state.abort("It starts again.")).catch(
    () => undefined,
  );

/** Asks as the code of one release of the site does, and brings its definition if that is wanted. */
async function callAs(definition: SiteDefinition, call: string, input: Json) {
  const site = exports.default({ props: { door: "site" } });
  const text = JSON.stringify(definition);
  const message = {
    call,
    input,
    visitor: null,
    extension: null,
    run: null,
    pressedBy: null,
    actor: "business",
  };
  const name = await sha256(text);
  const ask = () =>
    site.fetch(
      new Request("https://runtime/call", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Pakshi-Release": name },
        body: JSON.stringify(message),
      }),
    );
  const first = await ask();
  if (first.headers.get("Pakshi-Release") !== "unknown") return first.json();
  const told = await site.fetch(
    new Request("https://runtime/release", { method: "POST", body: text }),
  );
  return told.ok ? (await ask()).json() : told.json();
}

const askAs = (definition: SiteDefinition, collection: string) =>
  callAs(definition, "data.count", { collection, where: {}, language: null });

const live = async () => (await onSite("/pakshi/release")).json();
const asked = async () => (await env.SITE.fetch("https://site/asked")).json<number>();

const [one, two] = [withPlaces("rooms"), withPlaces("halls")];

const studio = () => exports.default.fetch(new Request("https://studio.example/studio/"));

it("works from the first visitor on, with nothing between a deployment and them", async () => {
  await deploy(one);
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
  expect(await live()).toEqual({ release: 1 });
  await deploy(two);
  expect(await askAs(two, "halls")).toEqual({ ok: 0 });
  await rest(1);
  expect(await live()).toEqual({ release: 2 });
  // A page of the release before can still be open.
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
  await rest(1);
  expect(await live()).toEqual({ release: 2 });
});

it("lets no visitor wait until the site has said which release is live", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await deployWith({ definitions: [one], hold: true });
  try {
    const answers = Array.from({ length: 50 }, () => askAs(two, "halls"));
    expect(await asked()).toBeGreaterThan(0);
    for (const answer of await Promise.all(answers)) expect(answer).toEqual({ ok: 0 });
  } finally {
    await env.SITE.fetch("https://site/release-definition");
  }
});

it("discovers the first deployment and later changes when only staff visit", async () => {
  await deploy(one);
  await studio();
  expect(await live()).toEqual({ release: 1 });
  await deploy(two);
  later(60);
  await studio();
  await rest(1);
  expect(await live()).toEqual({ release: 2 });
});

it("follows a site that got one visit, before the Runtime could reach the new version", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await askAs(two, "halls");
  later(20);
  await startAgain();
  await deploy(two);
  await rest(5);
  expect(await live()).toEqual({ release: 2 });
  await askAs(one, "rooms");
  await deploy(one);
  await rest(5);
  expect(await live()).toEqual({ release: 1 });
});

it("rests once the site and the Runtime agree", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await askAs(two, "halls");
  await rest(30);
  const count = await asked();
  expect(count).toBeGreaterThan(0);
  await rest(30);
  expect(await asked()).toBe(count);
  expect(await live()).toEqual({ release: 1 });
});

it("stays with the version that most visitors have", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  const visitors = async (...definitions: readonly SiteDefinition[]) => {
    await deploy(...definitions);
    for (let minutes = 0; minutes < 10; minutes += 1) {
      await askAs(two, "halls");
      await askAs(one, "rooms");
      await rest(1);
    }
    return live();
  };
  const nineOf = <A>(definition: A) => Array.from({ length: 9 }, () => definition);
  expect(await visitors(...nineOf(one), two)).toEqual({ release: 1 });
  expect(await visitors(one, two)).toEqual({ release: 1 });
  expect(await visitors(...nineOf(two), one)).toEqual({ release: 2 });
  expect(await visitors(one, two)).toEqual({ release: 2 });
});

it("keeps a release as long as somebody asks as it", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await deploy(two);
  await askAs(two, "halls");
  await rest(1);
  for (let days = 0; days < 40; days += 1) {
    later(86_400);
    await askAs(one, "rooms");
    await runDurableObjectAlarm(object());
  }
  await startAgain();
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
  const headers = { "Pakshi-Release": await sha256(JSON.stringify(one)) };
  expect(await (await onSite("/pakshi/release", { headers })).json()).toEqual({ release: 1 });
});

it("goes on with a release that fits, if a new Runtime can't read the live one", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await rows("UPDATE pakshi_releases SET definition = json_set(definition, '$.format', 99)");
  await startAgain();
  await deploy(two);
  expect(await askAs(two, "halls")).toEqual({ ok: 0 });
  await rest(1);
  expect(await live()).toEqual({ release: 2 });
});

it("can replace a live definition whose default a newer Runtime would refuse", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await rows(
    "UPDATE pakshi_releases SET definition = json_set(definition, '$.collections.rooms.fields.name.default', '')",
  );
  await startAgain();
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
  await deploy(two);
  expect(await askAs(two, "halls")).toEqual({ ok: 0 });
  await rest(1);
  expect(await live()).toEqual({ release: 2 });
});

it("stays with the release before if a new one doesn't fit, and says why", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  const broken = withPlaces("halls", { format: 99 });
  await deploy(broken);
  expect(await askAs(broken, "halls")).toEqual({
    refused: expect.stringContaining("npx pakshi runtime"),
  });
  await rest(1);
  expect(await live()).toEqual({ release: 1 });
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
});

/** Two versions share the visitors, and only the newer one has a form. Somebody sends it. */
async function sendNewForm(older: number) {
  const email = { from: "hello@site.example", provider: "site" } as const;
  const withForm = withPlaces("rooms", {
    email,
    collections: {
      wishes: { made: "form", fields: { name: { kind: "text" } }, notify: ["desk@site.example"] },
    },
    handlers: { ...one.handlers, events: [{ event: "form.submitted", name: "Thank them" }] },
  });
  const withoutForm = { ...one, email };
  await deploy(withoutForm);
  await askAs(withoutForm, "rooms");
  await deployWith({ definitions: [withoutForm, withForm], older });
  await askAs(withForm, "wishes");
  const body = new FormData();
  body.set("name", "Ben");
  body.set("pakshi.waited", "60000");
  const release = await sha256(JSON.stringify(withForm));
  const answer = await exports.default({ props: { door: "site" } }).fetch(
    new Request("https://site.example/pakshi/forms/wishes", {
      method: "POST",
      headers: { "Pakshi-Release": release, Origin: "https://site.example" },
      body,
      redirect: "manual",
    }),
  );
  expect(answer.status).toBe(303);
  await rest(1);
  expect(await live()).toEqual({ release: 1 });
}

it("tells staff about a form that only the newer of two versions has", async () => {
  await sendNewForm(0);
  await vi.waitFor(async () => {
    const sent = await env.SITE.fetch("https://site/emails");
    expect(await sent.json()).toEqual([
      { to: "desk@site.example", text: expect.stringContaining("Ben") },
    ]);
  });
});

it("asks for the version of the site that has a handler", async () => {
  await sendNewForm(20);
  await vi.waitFor(async () => {
    expect(await handlersSeen()).toContain("event:form.submitted:Thank them");
  });
});

it("keeps standalone setup closed after removing the only owner", async () => {
  const withoutMail = { ...one };
  delete withoutMail.email;
  await deploy(withoutMail);
  await askAs(withoutMail, "rooms");
  const owner = await openAsOwner();
  const { post } = await openDeployer();
  const email = "olga@site.example";
  const ask = async () =>
    (
      await post("/deploy/first-owner", JSON.stringify({ email, hosted: null, replace: null }))
    ).json();
  expect(await ask()).toEqual({ status: "initialized" });
  expect(await owner.call("staff.me", {})).toMatchObject({ email });
  const removed = await post("/deploy/staff/remove", JSON.stringify({ emails: [email] }));
  expect(await removed.json()).toMatchObject({ removed: [email], hasOwner: false });
  expect(await ask()).toEqual({ status: "initialized" });
});

it("keeps the follower on the live release until staff approve and retries after a restart", async () => {
  const branches = { made: "records", fields: { name: { kind: "text" } } } as const;
  const visits = {
    made: "records",
    fields: { branch: { kind: "reference", to: "branches" } },
  } as const;
  const ordinary = siteOf({ collections: { branches, visits } });
  const scoped = siteOf({ collections: { branches, visits: { ...visits, staffScope: "branch" } } });
  await deploy(ordinary);
  expect(await askAs(ordinary, "visits")).toEqual({ ok: 0 });
  const owner = await openAsOwner();
  await owner.call("records.create", {
    collection: "branches",
    id: "syd",
    values: { name: "Sydney" },
  });
  await deploy(scoped);
  expect(await askAs(scoped, "visits")).toMatchObject({
    failed: expect.stringContaining("review"),
  });
  await rest(1);
  expect(await live()).toEqual({ release: 1 });
  const { release, revision } = await owner.call("staff.scope_review", { release: 2 });
  const admin = await withApp(owner);
  await admin.call("staff.approve_scope", { release, revision });
  expect(await live()).toEqual({ release: 1 });
  const booking = { change: "create", collection: "visits", id: "one", values: { branch: "syd" } };
  expect(await callAs(scoped, "data.write", { changes: [booking] })).toMatchObject({
    ok: [{ id: "one" }],
  });
  expect(await askAs(scoped, "visits")).toEqual({ ok: 1 });
  await runInDurableObject(object(), (_, { storage }) =>
    storage.kv.put("pakshi/releases", { listed: [], others: "previous-worker" }),
  );
  await startAgain();
  expect(await askAs(scoped, "visits")).toEqual({ ok: 1 });
  await rest(3);
  expect(await live()).toEqual({ release: 2 });
  await deploy(ordinary);
  expect(await askAs(ordinary, "visits")).toEqual({ ok: 1 });
  await rest(1);
  expect(await live()).toEqual({ release: 2 });
});
