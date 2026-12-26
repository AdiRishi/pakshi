import type { SiteDefinition } from "@repo/definition";
import { sha256 } from "@repo/definition/values";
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
    body: JSON.stringify(definitions),
  });
};

/** Asks as the code of one release of the site does, and brings its definition if that is wanted. */
async function askAs(definition: SiteDefinition, collection: string) {
  const site = exports.default({ props: { door: "site" } });
  const text = JSON.stringify(definition);
  const message = {
    call: "data.count",
    input: { collection, where: {}, mine: false, language: null },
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
  if (first.status !== 409) return first.json();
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

it("works from the first visitor on, with nothing between a deployment and them", async () => {
  await deploy(one);
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
  expect(await live()).toBe("rooms");
  await deploy(two);
  expect(await askAs(two, "halls")).toEqual({ ok: 0 });
  expect(await live()).toBe("halls");
  // A page of the release before can still be open.
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
  expect(await live()).toBe("halls");
});

it("opens Studio for a site that nobody has visited yet", async () => {
  await deploy(one);
  await exports.default.fetch(new Request("https://studio.example/studio/"));
  expect(await live()).toBe("rooms");
});

it("doesn't take a version for live that only somebody tries", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  later(60);
  expect(await askAs(two, "halls")).toEqual({ ok: 0 });
  expect(await live()).toBe("rooms");
});

it("goes back with the site, and not while a part of the visitors still gets the new one", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  await deploy(one, two);
  await askAs(two, "halls");
  for (let minutes = 0; minutes < 3; minutes += 1) {
    later(60);
    await askAs(one, "rooms");
    await vi.waitFor(async () => expect(await live()).toBe("halls"));
  }
  await deploy(one);
  await vi.waitFor(async () => {
    later(20);
    await askAs(one, "rooms");
    expect(await live()).toBe("rooms");
  });
});

it("stays with the release before if a new one doesn't fit, and says why", async () => {
  await deploy(one);
  await askAs(one, "rooms");
  const broken = withPlaces("halls", { format: 99 });
  await deploy(broken);
  later(60);
  expect(await askAs(broken, "halls")).toEqual({
    refused: expect.stringContaining("npx pakshi runtime"),
  });
  expect(await live()).toBe("rooms");
  expect(await askAs(one, "rooms")).toEqual({ ok: 0 });
});
