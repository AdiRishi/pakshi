import { siteFormat } from "@repo/definition";
import { env } from "cloudflare:workers";
import { beforeEach, expect, inject, it, onTestFinished, vi } from "vitest";

import { giveRuntime, tryRuntime } from "../../src/installation/upgrades";
import { openPlatform } from "../../src/platform";
import { site } from "../../src/site";
import { type Invited, invite, local, openInstallation, openRuntime, publish } from "../cloud";

const { visitor: ada, by } = await openInstallation();
/** What an administrator presses. */
const tryOn = async (id: string, { params }: Invited) => {
  const actor = await by();
  await ada.run(() => tryRuntime(actor, id, params.project));
};
const give = async (id: string) => {
  const actor = await by();
  await ada.run(() => giveRuntime(actor, id));
};

/** A rollout takes in every site and starts from the version that all have. So each test has its own. */
beforeEach(async () => {
  const own = await ada.run(async () => {
    const { projects, runtimes } = site.system.data;
    for (const { id } of await projects.all({ where: { takenOffline: false } }))
      await projects.update(id, { takenOffline: true });
    return runtimes.get({ name: inject("cloud").engine.version });
  });
  expect.assert(own);
  await give(own.id);
});

it("gives a new Runtime to a project to try, and to all once an administrator says so", async () => {
  const [noor, milo] = [await invite("noor"), await invite("milo")];
  await noor.deploy("one");
  await milo.deploy("one");
  const first = (await noor.record())?.liveRuntime;
  expect(first).toMatch(/^1\.0\.0-/u);

  await publish(noor, "2.0.0-good");
  await local.advance("2 minutes");
  await noor.deploy("two");
  expect((await noor.record())?.liveRuntime).toBe(first);

  const { id } = await openRuntime(noor, "2.0.0-good");
  await tryOn(id, noor);
  expect((await noor.record())?.liveRuntime).toBe("2.0.0-good");
  await local.advance("2 minutes");
  expect((await noor.record())?.liveRuntime).toBe("2.0.0-good");
  expect(await noor.page()).toBe("two");
  expect((await milo.record())?.liveRuntime).toBe(first);
  // It keeps what it tries, also when somebody deploys it.
  await noor.deploy("one");
  expect((await noor.record())?.liveRuntime).toBe("2.0.0-good");

  await give(id);
  await local.advance("2 minutes");
  expect((await milo.record())?.liveRuntime).toBe("2.0.0-good");
  expect(await milo.page()).toBe("one");
}, 60_000);

/** What Cloudflare has for a project, whatever its record says. */
const findRuntime = async ({ visitor, projectId: id, params }: Invited) => {
  const found = await visitor.run(() => openPlatform().findLive({ id, name: params.project }));
  return found.status === "done" ? found.live?.runtime : null;
};

it("resumes a Runtime upgrade if the engine stops before answering", async () => {
  const livia = await invite("livia");
  await livia.deploy("one");
  await publish(livia, "2.1.0-good");
  await local.advance("1 minute");
  const { id } = await openRuntime(livia, "2.1.0-good");
  const { ENGINE } = env;
  onTestFinished(() => void Object.assign(env, { ENGINE }));
  const converge: typeof ENGINE.converge = async () => {
    Object.assign(env, { ENGINE });
    throw new Error("The engine stopped.");
  };
  Object.assign(env, { ENGINE: { ...ENGINE, converge } });
  await tryOn(id, livia);
  await local.advance("2 minutes");
  expect(await livia.record()).toMatchObject({
    liveRuntime: "2.1.0-good",
    refusedRuntime: null,
    run: null,
  });
  expect(await livia.page()).toBe("one");
});

it("leaves a project as it was if a Runtime doesn't work, and stops after some failures", async () => {
  const people = await Promise.all(["luca", "kofi", "jana", "ines", "hiro"].map(invite));
  const [luca] = people;
  if (!luca) throw new Error("Nobody came.");
  for (const person of people) await person.deploy("one");
  const before = (await luca.record())?.liveRuntime;
  await publish(luca, "3.0.0-bad");
  // It starts, and can't prepare a release.
  const works = globalThis.fetch;
  onTestFinished(() => void vi.stubGlobal("fetch", works));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const { url, headers } = new Request(input, init);
    return url.endsWith("/deploy/prepare") && headers.get("Pakshi-Version") === "3.0.0-bad"
      ? Response.json({ refused: "This version is broken." }, { status: 422 })
      : works(input, init);
  });
  await local.advance("2 minutes");
  const { id } = await openRuntime(luca, "3.0.0-bad");
  await give(id);
  await local.advance("5 minutes");

  const records = await Promise.all(people.map(({ record }) => record()));
  expect(await Promise.all(people.map(findRuntime))).toEqual(people.map(() => before));
  // Four got it at the same time, and the fifth never.
  expect(records.filter((record) => record?.refusedRuntime === "3.0.0-bad")).toHaveLength(4);
  expect(records.every((record) => record?.run === null && record.wantedRuntime === before)).toBe(
    true,
  );
  expect(await openRuntime(luca, "3.0.0-bad")).toMatchObject({
    stopped: true,
    problem: expect.stringContaining("kept the version before"),
    projectsWithIt: 0,
  });
  vi.stubGlobal("fetch", works);
  expect(await luca.status()).toMatchObject({ refused: null, working: null });
  // Whoever deploys now isn't stopped by it.
  await luca.deploy("two");
  expect(await luca.page()).toBe("two");
}, 90_000);

it("gives no new Runtime to a project that is offline, and to it once it comes back", async () => {
  const greta = await invite("greta");
  await greta.deploy("one");
  const before = (await greta.record())?.liveRuntime;
  await publish(greta, "4.0.0-good");
  await local.advance("1 minute");
  await greta.takeOffline();
  await give((await openRuntime(greta, "4.0.0-good")).id);
  await local.advance("3 minutes");
  expect(await greta.record()).toMatchObject({
    run: null,
    liveRuntime: before,
    refusedRuntime: null,
  });
  expect(await greta.page()).toBeNull();

  await greta.bringBack();
  await local.advance("3 minutes");
  expect((await greta.record())?.liveRuntime).toBe("4.0.0-good");
  expect(await greta.page()).toBe("one");
});

it("skips projects whose release is too old for a version, and tells their leads once", async () => {
  const people = await Promise.all(["edith", "bruno", "clara", "dario"].map(invite));
  const [edith] = people;
  if (!edith) throw new Error("Nobody came.");
  for (const person of people) await person.deploy("one");
  const before = (await edith.record())?.liveRuntime;
  for (const version of ["5.0.0-new", "6.0.0-new"]) {
    await publish(edith, version, {
      oldest: siteFormat + 1,
      newest: siteFormat + 2,
    });
    await local.advance("1 minute");
    const { id } = await openRuntime(edith, version);
    await expect(tryOn(id, edith)).rejects.toThrow("too old");
    await give(id);
    await local.advance("3 minutes");
    expect(await openRuntime(edith, version)).toMatchObject({ stopped: false, problem: null });
    expect(await edith.record()).toMatchObject({ liveRuntime: before, skippedRuntime: version });
  }
  const told = (await local.emails()).filter(({ subject }) =>
    subject.startsWith("edith-site needs a newer version"),
  );
  expect(told).toHaveLength(1);
  // A deployment of the same Pakshi isn't stopped by it either.
  await edith.deploy("two");
  expect(await edith.page()).toBe("two");
}, 60_000);
