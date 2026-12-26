import type { SiteDefinition } from "@repo/definition";
import { sha256 } from "@repo/definition/values";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { rows } from "../support/database.ts";
import { siteOf } from "../support/studio.ts";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") }));
afterEach(() => vi.useRealTimers());
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

const withPlaces = (name: string, more: Partial<SiteDefinition> = {}) =>
  siteOf({
    collections: { [name]: { made: "records", fields: { name: { kind: "text" } } } },
    ...more,
  });

/** What the owner's tool does: the site's binding leads to this from now on. */
const deploy = async (...definitions: readonly SiteDefinition[]) => {
  await env.SITE.fetch("https://site/deploy", {
    method: "POST",
    body: JSON.stringify({ definitions }),
  });
};

const object = () => env.OBJECT.get(env.OBJECT.idFromName("site"));
/** Nobody comes. Only the object's own alarm rings. */
async function rest(minutes: number) {
  for (let left = minutes * 60; left > 0; left -= 10) {
    later(10);
    await runDurableObjectAlarm(object());
  }
}
const startAgain = () =>
  runInDurableObject(object(), (_, state) => state.abort("It starts again.")).catch(
    () => undefined,
  );

/** Asks as the code of one release of the site does, and brings its definition if that is wanted. */
async function askAs(definition: SiteDefinition, collection: string) {
  const site = exports.default({ props: { door: "site" } });
  const text = JSON.stringify(definition);
  const message = {
    call: "data.count",
    input: { collection, where: {}, language: null },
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

/** The collection of the release that Studio, the jobs and the events follow. */
async function live() {
  const [found] = await rows(
    "SELECT definition FROM pakshi_releases WHERE live_at IS NOT NULL ORDER BY live_at DESC, number DESC LIMIT 1",
  );
  const definition: SiteDefinition = JSON.parse(String(found?.["definition"]));
  return Object.keys(definition.collections)[0];
}

const [one, two] = [withPlaces("rooms"), withPlaces("halls")];

const studio = () => exports.default.fetch(new Request("https://studio.example/studio/"));

it("works from the first visitor on, with nothing between a deployment and them", async () => {
  await deploy(one);
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
  expect(await live()).toBe("rooms");
  await deploy(two);
  expect(await askAs(two, "halls")).toEqual({ ok: 0 });
  await rest(1);
  expect(await live()).toBe("halls");
  // A page of the release before can still be open.
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
  await rest(1);
  expect(await live()).toBe("halls");
});

it("lets no visitor wait until the site has said which release is live", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await env.SITE.fetch("https://site/deploy", {
    method: "POST",
    body: JSON.stringify({ definitions: [one], isSlow: true }),
  });
  const began = performance.now();
  const answers = await Promise.all(Array.from({ length: 50 }, () => askAs(two, "halls")));
  expect(new Set(answers.map((answer) => JSON.stringify(answer)))).toEqual(new Set(['{"ok":0}']));
  expect(performance.now() - began).toBeLessThan(4_000);
});

it("opens Studio for a site that nobody has visited yet", async () => {
  await deploy(one);
  await studio();
  expect(await live()).toBe("rooms");
});

it("follows a site that got one visit, before the Runtime could reach the new version", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await askAs(two, "halls");
  later(20);
  await startAgain();
  await deploy(two);
  await rest(5);
  expect(await live()).toBe("halls");
  await askAs(one, "rooms");
  await deploy(one);
  await rest(5);
  expect(await live()).toBe("rooms");
});

it("follows a deployment that nobody has visited, once staff open Studio", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await deploy(two);
  later(60);
  await studio();
  await rest(1);
  expect(await live()).toBe("halls");
});

it("rests once the site and the Runtime agree", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await askAs(two, "halls");
  await rest(30);
  const looking = await runInDurableObject(object(), (_, { storage }) =>
    storage.kv.get("pakshi/looking"),
  );
  expect(looking).toBeUndefined();
  expect(await live()).toBe("rooms");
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
  expect(await visitors(...nineOf(one), two)).toBe("rooms");
  expect(await visitors(one, two)).toBe("rooms");
  expect(await visitors(...nineOf(two), one)).toBe("halls");
  expect(await visitors(one, two)).toBe("halls");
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
  expect(await rows("SELECT number FROM pakshi_releases ORDER BY number")).toHaveLength(2);
});

it("goes on with a release that fits, if a new Runtime can't read the live one", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await rows(
    `UPDATE pakshi_releases SET definition = replace(definition, '"format":5', '"format":99')`,
  );
  await startAgain();
  await deploy(two);
  expect(await askAs(two, "halls")).toEqual({ ok: 0 });
  await rest(1);
  expect(await live()).toBe("halls");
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
  expect(await live()).toBe("rooms");
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
});
