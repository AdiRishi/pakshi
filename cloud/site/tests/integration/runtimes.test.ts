import { siteFormat } from "@repo/definition";
import { env } from "cloudflare:workers";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { giveRuntime, tryRuntime } from "../../src/installation/upgrades";
import { openInstallation as overview } from "../../src/pages/installation";
import { openSite } from "../../src/pages/site";
import { openPlatform } from "../../src/platform";
import { site } from "../../src/site";
import {
  cloud,
  intercept,
  type Invited,
  invite,
  local,
  openInstallation,
  openRuntime,
  publish,
} from "../cloud";

const { visitor: ada, by } = await openInstallation();
const view = ({ visitor, params }: Invited) =>
  visitor.run(() => openSite({ name: params.project }));
const versionOf = async (project: Invited) => (await view(project)).runtime;
const release = async (name: string) =>
  (await ada.run(() => overview())).versions.find((version) => version.name === name);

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
    return runtimes.get({ name: cloud.engine.version });
  });
  expect.assert(own);
  await give(own.id);
});

it("gives a new Runtime to a project to try, and to all once an administrator says so", async () => {
  const [noor, milo] = [await invite("noor"), await invite("milo")];
  await noor.deploy("one");
  await milo.deploy("one");
  const first = await versionOf(noor);
  expect(first).toMatch(/^1\.0\.0-/u);

  await publish(noor, "2.0.0-good");
  await local.advance("2 minutes");
  await noor.deploy("two");
  expect(await versionOf(noor)).toBe(first);

  const { id } = await openRuntime(noor, "2.0.0-good");
  await tryOn(id, noor);
  expect(await versionOf(noor)).toBe("2.0.0-good");
  await local.advance("2 minutes");
  expect(await versionOf(noor)).toBe("2.0.0-good");
  expect(await noor.page()).toBe("two");
  expect(await versionOf(milo)).toBe(first);
  // It keeps what it tries, also when somebody deploys it.
  await noor.deploy("one");
  expect(await versionOf(noor)).toBe("2.0.0-good");

  await give(id);
  await local.advance("2 minutes");
  expect(await versionOf(milo)).toBe("2.0.0-good");
  expect(await milo.page()).toBe("one");
}, 60_000);

/** What Cloudflare has for a project, whatever its record says. */
const findRuntime = async ({ visitor, projectId: id, params }: Invited) => {
  const found = await visitor.run(() => openPlatform().findLive({ id, name: params.project }));
  return found.status === "done" ? found.live?.runtime : null;
};

async function interruptRelease(id: string) {
  const batch = site.system.batch.bind(site.system);
  const lost = new Error("Lost the reply after releasing the Runtime");
  using reply = vi.spyOn(site.system, "batch");
  reply.mockImplementationOnce(async (write) => {
    await batch(write);
    throw lost;
  });
  await expect(give(id)).rejects.toThrow(lost);
}

it("retires old trials after an interrupted release and keeps trials started afterwards", async () => {
  const [shop, radio, school] = [
    await invite("shop"),
    await invite("radio"),
    await invite("school"),
  ];
  for (const person of [shop, radio, school]) await person.deploy("one");
  await publish(shop, "7.0.0-trial");
  await publish(shop, "8.0.0-default");
  await local.advance("1 minute");
  const trial = await openRuntime(shop, "7.0.0-trial");
  const next = await openRuntime(shop, "8.0.0-default");
  await tryOn(trial.id, shop);
  await tryOn(trial.id, radio);
  await local.advance("1 minute");
  expect(await findRuntime(radio)).toBe("7.0.0-trial");

  await interruptRelease(next.id);
  expect(await release(next.name)).toMatchObject({ isForAll: true });
  await shop.deploy("two");
  expect(await findRuntime(shop)).toBe("8.0.0-default");
  await tryOn(trial.id, school);
  await local.advance("2 minutes");
  expect(await findRuntime(radio)).toBe("8.0.0-default");
  await school.deploy("two");
  expect(await findRuntime(school)).toBe("7.0.0-trial");

  await interruptRelease(next.id);
  await local.advance("2 minutes");
  expect(await findRuntime(school)).toBe("8.0.0-default");
}, 60_000);

it("keeps a failed trial site on its working Runtime when publication is interrupted", async () => {
  const press = await invite("press");
  await press.deploy("one");
  const working = await findRuntime(press);
  await publish(press, "9.0.0-refused");
  await local.advance("1 minute");
  const trial = await openRuntime(press, "9.0.0-refused");
  const resume = intercept(({ url, headers }) =>
    url.endsWith("/deploy/prepare") && headers.get("Pakshi-Version") === trial.name
      ? Response.json({ refused: "This version is broken." }, { status: 422 })
      : undefined,
  );
  await tryOn(trial.id, press);
  await local.advance("2 minutes");
  expect((await view(press)).upgrade).toMatchObject({ version: trial.name, isTried: true });
  resume();
  await interruptRelease(trial.id);
  await local.advance("2 minutes");
  expect(await findRuntime(press)).toBe(working);
  expect((await view(press)).upgrade).toMatchObject({ version: trial.name, isTried: false });
  expect(await release(trial.name)).toMatchObject({ skipped: 1, problem: null });
});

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
  expect(await view(livia)).toMatchObject({
    runtime: "2.1.0-good",
    upgrade: null,
    working: null,
  });
  expect(await livia.page()).toBe("one");
});

it("leaves a project as it was if a Runtime doesn't work, and stops after some failures", async () => {
  const people = await Array.fromAsync(["luca", "kofi", "jana", "ines", "hiro"], (name) =>
    invite(name),
  );
  const [luca] = people;
  if (!luca) throw new Error("Nobody came.");
  for (const person of people) await person.deploy("one");
  const before = await versionOf(luca);
  await publish(luca, "3.0.0-bad");
  // It starts, and can't prepare a release.
  const recover = intercept(({ url, headers }) => {
    return url.endsWith("/deploy/prepare") && headers.get("Pakshi-Version") === "3.0.0-bad"
      ? Response.json({ refused: "This version is broken." }, { status: 422 })
      : undefined;
  });
  await local.advance("2 minutes");
  const { id } = await openRuntime(luca, "3.0.0-bad");
  await give(id);
  await local.advance("5 minutes");

  const sites = await Promise.all(people.map(view));
  expect(await Promise.all(people.map(findRuntime))).toEqual(people.map(() => before));
  // Four got it at the same time, and the fifth never.
  expect(sites.filter(({ upgrade }) => upgrade?.version === "3.0.0-bad")).toHaveLength(4);
  expect(sites.every((site) => site.working === null && site.runtime === before)).toBe(true);
  expect(await release("3.0.0-bad")).toMatchObject({
    isStopped: true,
    problem: expect.stringContaining("kept the version before"),
    withIt: 0,
  });
  recover();
  expect(await luca.status()).toMatchObject({ refused: null, working: null });
  // Whoever deploys now isn't stopped by it.
  await luca.deploy("two");
  expect(await luca.page()).toBe("two");
}, 90_000);

it("gives no new Runtime to a project that is offline, and to it once it comes back", async () => {
  const greta = await invite("greta");
  await greta.deploy("one");
  const before = await versionOf(greta);
  await publish(greta, "4.0.0-good");
  await local.advance("1 minute");
  await greta.takeOffline();
  await give((await openRuntime(greta, "4.0.0-good")).id);
  await local.advance("3 minutes");
  expect(await view(greta)).toMatchObject({
    working: null,
    runtime: before,
    upgrade: null,
  });
  expect(await greta.page()).toBeNull();

  await greta.bringBack();
  await local.advance("3 minutes");
  expect(await versionOf(greta)).toBe("4.0.0-good");
  expect(await greta.page()).toBe("one");
});

it("skips projects whose release is too old for a version, and tells their owners once", async () => {
  const people = await Array.fromAsync(["edith", "bruno", "clara", "dario"], (name) =>
    invite(name),
  );
  const [edith] = people;
  if (!edith) throw new Error("Nobody came.");
  for (const person of people) await person.deploy("one");
  const before = await versionOf(edith);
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
    expect(await release(version)).toMatchObject({ isStopped: false, problem: null });
    expect(await view(edith)).toMatchObject({
      runtime: before,
      upgrade: { version, isTried: false },
    });
  }
  const told = (await local.emails()).filter(({ subject }) =>
    subject.startsWith("edith-site needs a newer version"),
  );
  expect(told).toHaveLength(1);
  // A deployment of the same Pakshi isn't stopped by it either.
  await edith.deploy("two");
  expect(await edith.page()).toBe("two");
}, 60_000);
