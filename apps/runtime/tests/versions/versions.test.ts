import {
  createRewinding,
  siteObjectName,
  staffSignInPath,
  whichReleasePath,
} from "@repo/definition/hosting";
import { activateRelease as makeLive } from "@repo/kernel";
import { Database } from "@repo/module/runtime";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vitest";

import { sendBackup } from "../../src/backup/workflow.ts";
import { openDeployer } from "../integration/deployer.ts";
import { rows } from "../support/database.ts";
import { activateRelease, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("lets deployers select a Runtime for one request and switch the default both ways", async () => {
  const { get, post } = await openDeployer();
  const answering = async (headers = {}) => {
    const about = await get("/deploy/backup", headers);
    expect(about.status).toBe(200);
    return (await about.json<{ version: string }>()).version;
  };
  const switchTo = (to: string) => post("/deploy/runtime", JSON.stringify({ to }));

  expect(await answering({ "Pakshi-Version": "next" })).toBe("next");
  expect((await get("/deploy/backup", { "Pakshi-Version": "other" })).status).toBe(404);
  expect(await answering()).toBe("before");

  expect((await switchTo("next")).status).toBe(200);
  expect(await answering({ "Pakshi-Version": "before" })).toBe("before");
  expect(await answering()).toBe("next");
  expect((await switchTo("before")).status).toBe(200);
  expect(await answering()).toBe("before");
  expect((await switchTo("other")).status).toBe(422);
  expect(await answering()).toBe("before");
});

it("switches visitors and Studio back in the same millisecond without moving pinned releases", async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-07T08:00:00Z") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const site = async (release?: number) => {
    const answer = await onSite(whichReleasePath, undefined, release);
    expect(answer.status).toBe(200);
    return { version: answer.headers.get("Answered-By"), body: await answer.json() };
  };
  const first = await openSite(
    siteOf({
      name: "Newsroom",
      collections: { articles: { made: "content", fields: { title: { kind: "text" } } } },
    }),
  );
  const owner = await openAsOwner();
  const studio = async () => {
    const answer = await owner.send(staffSignInPath, {
      method: "POST",
      body: JSON.stringify({ call: "sign_in.read_site", input: {} }),
    });
    expect(answer.status).toBe(200);
    return { version: answer.headers.get("Answered-By"), body: await answer.json() };
  };
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(siteOf({ name: "Archive" })), {
    "Pakshi-Version": "next",
  });
  expect(prepared.status).toBe(200);
  const { release: second } = await prepared.json<{ release: number }>();
  const before = { version: "before", body: { release: first } };
  const next = { version: "next", body: { release: second } };
  expect(await site()).toEqual(before);
  expect(await site(second)).toEqual(next);
  expect(await studio()).toEqual({ version: "before", body: { ok: { name: "Newsroom" } } });

  await activateRelease(second);
  expect(await site()).toEqual(next);
  expect(await site(first)).toEqual(before);
  const preview = exports.default({ props: { door: "preview", release: first } });
  const answer = await preview.fetch(new Request("https://site.example" + whichReleasePath));
  expect(answer.headers.get("Answered-By")).toBe("next");
  expect(await answer.json()).toEqual({ release: first });
  expect(await studio()).toEqual({ version: "next", body: { ok: { name: "Archive" } } });

  await activateRelease(first);
  expect(await site()).toEqual(before);
  expect(await site(second)).toEqual(next);
  expect(await studio()).toEqual({ version: "before", body: { ok: { name: "Newsroom" } } });
  const article = { collection: "articles", id: "opening" };
  await owner.call("content.save_draft", {
    ...article,
    language: "en",
    values: { title: "Doors open" },
    seo: null,
    revision: null,
  });
  const saved = await owner.call("content.open", article);
  expect(saved.languages[0]?.values).toMatchObject({ title: "Doors open" });
});

const object = () => env.OBJECT.getByName(siteObjectName);
const next = { "Pakshi-Version": "next" };
const before = { "Pakshi-Version": "before" };

async function restrictedSite() {
  const first = await openSite(siteOf({ format: 5 }));
  const { get, post } = await openDeployer();
  const prepare = async (definition: ReturnType<typeof siteOf>) => {
    const response = await post("/deploy/prepare", JSON.stringify(definition), next);
    expect(response.status).toBe(200);
    return (await response.json<{ release: number }>()).release;
  };
  await activateRelease(await prepare(siteOf({})));
  const release = await prepare(
    siteOf({
      collections: {
        branches: { made: "records", fields: { name: { kind: "text" } } },
        requests: {
          made: "records",
          staffScope: "branch",
          fields: { branch: { kind: "reference", to: "branches" } },
        },
      },
    }),
  );
  expect((await onSite(whichReleasePath, undefined, first)).headers.get("Answered-By")).toBe(
    "before",
  );
  // Simulate the database left by a release that could activate staffScope.
  await runInDurableObject(object(), (_, { storage }) =>
    Effect.runSync(makeLive(release).pipe(Effect.provide(Database.layer(storage)))),
  );
  return { first, release, get, post };
}

it("blocks a cached older module for pinned site, preview and named requests after a restriction goes live", async () => {
  const { first, get } = await restrictedSite();
  const preview = exports.default({ props: { door: "preview", release: first } });
  expect((await onSite(whichReleasePath, undefined, first)).status).toBe(503);
  expect((await preview.fetch(new Request("https://site.example" + whichReleasePath))).status).toBe(
    503,
  );
  expect((await get("/deploy/backup", before)).status).toBe(422);
  expect((await get("/deploy/backup")).headers.get("Answered-By")).toBe("next");
});

it("refuses an incompatible activation even when a version header overrides the release pin", async () => {
  const { first, release, get, post } = await restrictedSite();
  for (const headers of [next, before]) {
    const refused = await post("/deploy/activate", JSON.stringify({ release: first }), headers);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ refused: expect.stringContaining("staffScope") });
  }
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: release });
});

it("keeps the live version and release mappings when a rewind asks for an incapable Runtime", async () => {
  const { first, get, post } = await restrictedSite();
  await rows(createRewinding);
  const refused = await post("/deploy/runtime", JSON.stringify({ to: "before" }));
  expect(refused.status).toBe(422);
  expect(await refused.json()).toMatchObject({ refused: expect.stringContaining("staffScope") });
  expect(await (await get("/deploy/status")).json()).toMatchObject({
    runtimes: { live: "next" },
    releases: expect.arrayContaining([{ release: first, version: "before" }]),
    staffScope: { required: true, capable: ["next"] },
  });
});

it("refuses a missing release pin instead of silently moving it to the live Runtime", async () => {
  const { first, get, post } = await restrictedSite();
  await runInDurableObject(object(), (_, { storage }) =>
    storage.kv.put("pakshi/releases", {
      listed: [{ release: first, version: "gone" }],
      others: "next",
    }),
  );
  expect((await onSite(whichReleasePath, undefined, first)).status).toBe(503);
  expect((await post("/deploy/activate", JSON.stringify({ release: first }))).status).toBe(422);
  expect((await get("/deploy/backup")).headers.get("Answered-By")).toBe("next");
});

it("checks the default version after restart when the script lost the live version", async () => {
  const { get, post } = await restrictedSite();
  await runInDurableObject(object(), (_, { storage }) => storage.kv.put("pakshi/live", "gone"));
  await expect(runInDurableObject(object(), (_, state) => state.abort("Restart"))).rejects.toThrow(
    "Restart",
  );
  expect((await get("/deploy/backup")).status).toBe(422);
  expect((await onSite(whichReleasePath)).status).toBe(503);
  const backup = await sendBackup(env, { id: "one", day: "2026-12-10" }, { kind: "expire" }).catch(
    (error: Error) => error,
  );
  expect(backup).toMatchObject({ message: expect.stringContaining("staffScope") });
  expect(await (await get("/deploy/status", next)).json()).toMatchObject({
    staffScope: { required: true, capable: ["next"] },
  });
  expect((await post("/deploy/runtime", JSON.stringify({ to: "next" }), next)).status).toBe(200);
  expect((await get("/deploy/backup")).headers.get("Answered-By")).toBe("next");
});
