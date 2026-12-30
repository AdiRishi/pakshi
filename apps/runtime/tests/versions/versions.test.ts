import {
  createRewinding,
  siteObjectName,
  staffSignInPath,
  whichReleasePath,
} from "@repo/definition/hosting";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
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

const scoped = siteOf({
  collections: {
    branches: { made: "records", fields: { name: { kind: "text" } } },
    requests: {
      made: "records",
      staffScope: "branch",
      fields: { branch: { kind: "reference", to: "branches" } },
    },
  },
});

async function restrictedSite() {
  const first = await openSite(siteOf({ format: 5 }));
  const { get, post } = await openDeployer();
  const prepare = async (definition: ReturnType<typeof siteOf>) => {
    const response = await post("/deploy/prepare", JSON.stringify(definition), next);
    expect(response.status).toBe(200);
    return (await response.json<{ release: number }>()).release;
  };
  await activateRelease(await prepare(siteOf({})));
  const release = await prepare(scoped);
  expect((await onSite(whichReleasePath, undefined, first)).headers.get("Answered-By")).toBe(
    "before",
  );
  await activateRelease(release);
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

it("requires a capable live Runtime before the first restriction and preserves it across restart", async () => {
  const live = await openSite(siteOf({ format: 5 }));
  const { post, get } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(scoped), next);
  const { release } = await prepared.json<{ release: number }>();
  const probe = () => onSite(whichReleasePath, undefined, release);
  expect((await probe()).status).toBe(422);
  await expect(activateRelease(release)).rejects.toThrow(/422.*staffScope/u);
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live });
  expect((await post("/deploy/runtime", JSON.stringify({ to: "next" }))).ok).toBe(true);
  expect((await probe()).status).toBe(200);
  await activateRelease(release);
  await expect(runInDurableObject(object(), (_, state) => state.abort("Restart"))).rejects.toThrow(
    "Restart",
  );
  expect(await (await get("/deploy/status")).json()).toMatchObject({
    live: release,
    runtimes: { live: "next" },
    staffScope: { required: true },
  });
});

it("keeps enforcing stored restrictions if the live release disappears", async () => {
  const { get, post, first } = await restrictedSite();
  await rows("UPDATE pakshi_releases SET live_at = NULL");
  expect((await get("/deploy/backup", before)).status).toBe(422);
  const prepared = await post("/deploy/prepare", JSON.stringify(siteOf({})), next);
  const { release } = await prepared.json<{ release: number }>();
  await expect(activateRelease(release)).rejects.toThrow(/422.*restrictions/u);
  expect((await onSite(whichReleasePath, undefined, first)).status).toBe(503);
  expect(await (await get("/deploy/status")).json()).toMatchObject({
    live: null,
    staffScope: { required: true },
  });
});

const desks = (optional: boolean) =>
  siteOf({
    collections: { desks: { made: "records", fields: { name: { kind: "text", optional } } } },
  });

it("undoes the Runtime switch if the final data check fails after activation writes", async () => {
  const live = await openSite(desks(true));
  const { get, post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(desks(false)), next);
  const { release } = await prepared.json<{ release: number }>();
  await rows(`CREATE TRIGGER interrupt_switch AFTER UPDATE OF live_at ON pakshi_releases
    BEGIN DELETE FROM pakshi_shape_check; END`);
  await expect(activateRelease(release)).rejects.toThrow(/422.*changed/u);
  const status = async () => (await get("/deploy/status")).json();
  expect(await status()).toMatchObject({ live, runtimes: { live: "before" } });
  await expect(runInDurableObject(object(), (_, state) => state.abort("Restart"))).rejects.toThrow(
    "Restart",
  );
  expect(await status()).toMatchObject({ live, runtimes: { live: "before" } });
  await rows("DROP TRIGGER interrupt_switch");
  await activateRelease(release);
  expect(await status()).toMatchObject({ live: release, runtimes: { live: "next" } });
});

it("waits for deferred work in an older Runtime before opening a restricted release", async () => {
  const first = await openSite(siteOf({}));
  const { get, post } = await openDeployer();
  const prepare = async (site: ReturnType<typeof siteOf>) => {
    const response = await post("/deploy/prepare", JSON.stringify(site), next);
    return (await response.json<{ release: number }>()).release;
  };
  await activateRelease(await prepare(siteOf({})));
  const release = await prepare(scoped);
  expect((await onSite("/defer", undefined, first)).ok).toBe(true);
  try {
    await expect(activateRelease(release)).rejects.toThrow(/422.*older Runtime/u);
    expect(await (await get("/deploy/status")).json()).toMatchObject({
      staffScope: { required: false },
    });
  } finally {
    await onSite("/finish", undefined, first);
  }
  await activateRelease(release);
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: release });
});

it("refuses a replacement of the selected release during data validation", async () => {
  const { get, post } = await openDeployer();
  const live = await openSite(desks(true));
  const prepared = await post("/deploy/prepare", JSON.stringify(desks(false)), next);
  const { release } = await prepared.json<{ release: number }>();
  await rows(`CREATE TRIGGER replace_candidate AFTER UPDATE ON pakshi_shape_check
    BEGIN UPDATE pakshi_releases SET prepared_at = prepared_at + 1 WHERE live_at IS NULL; END`);
  await expect(activateRelease(release)).rejects.toThrow(/422.*changed/u);
  expect(await (await get("/deploy/status")).json()).toMatchObject({
    live,
    runtimes: { live: "before" },
  });
  await rows("DROP TRIGGER replace_candidate");
  await activateRelease(release);
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: release });
});
