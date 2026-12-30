import { siteFormat } from "@repo/definition";
import { env } from "cloudflare:workers";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { giveRuntime, tryRuntime } from "../../src/installation/upgrades";
import { openInstallation as overview } from "../../src/pages/installation";
import { keepCurrent, openSite } from "../../src/pages/site";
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
  const failed = {
    name: "press-site",
    current: working,
    reason: expect.stringContaining("This version is broken."),
  };
  expect((await release(trial.name))?.sites).toMatchObject([{ ...failed, status: "reverted" }]);
  resume();
  await interruptRelease(trial.id);
  await local.advance("2 minutes");
  expect(await findRuntime(press)).toBe(working);
  expect((await view(press)).upgrade).toMatchObject({ version: trial.name, isTried: false });
  expect(await release(trial.name)).toMatchObject({
    skipped: 1,
    problem: null,
    sites: [{ ...failed, status: "skipped" }],
  });
});

it("shows the site that reverted alongside four updates even when the rollout continues", async () => {
  const library = await invite("library");
  const museum = await invite("museum");
  const others = [await invite("opera"), await invite("radiohall"), await invite("theatre")];
  for (const project of [library, museum, ...others]) await project.deploy("one");
  const working = await findRuntime(museum);
  expect(working).toBe(cloud.engine.version);
  const target = "2.2.0-mixed";
  await publish(library, target);
  await local.advance("1 minute");
  const { id } = await openRuntime(library, target);
  await tryOn(id, library);
  await local.advance("1 minute");
  await give(id);
  expect((await release(target))?.sites).toMatchObject([
    { name: "library-site", current: target, status: "updated" },
    { name: "museum-site", current: working, status: "waiting" },
    { name: "opera-site", status: "waiting" },
    { name: "radiohall-site", status: "waiting" },
    { name: "theatre-site", status: "waiting" },
  ]);

  const reason = "Two exhibitions have the same booking code.";
  intercept(({ url }) =>
    url.includes("museum-site--studio.") && url.endsWith("/deploy/activate")
      ? Response.json({ refused: reason }, { status: 422 })
      : undefined,
  );
  await local.advance("3 minutes");
  expect(await release(target)).toMatchObject({
    isForAll: true,
    isStopped: false,
    withIt: 4,
    waiting: 0,
    sites: [
      { name: "library-site", current: target, status: "updated" },
      {
        name: "museum-site",
        current: working,
        status: "reverted",
        reason: expect.stringContaining(reason),
      },
      { name: "opera-site", current: target, status: "updated" },
      { name: "radiohall-site", current: target, status: "updated" },
      { name: "theatre-site", current: target, status: "updated" },
    ],
  });
  expect(await Promise.all([library, ...others].map(findRuntime))).toEqual([
    target,
    target,
    target,
    target,
  ]);
  expect(await findRuntime(museum)).toBe(working);
  expect(await museum.page()).toBe("one");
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
  await local.advance("0 minutes");
  expect((await release("2.1.0-good"))?.sites).toMatchObject([
    {
      status: "waiting",
      reason: expect.stringContaining("tries again"),
      trouble: "The engine stopped.",
    },
  ]);
  await local.advance("2 minutes");
  expect(await view(livia)).toMatchObject({
    runtime: "2.1.0-good",
    upgrade: null,
    working: null,
  });
  expect(await livia.page()).toBe("one");
});

it("reports an outdated console record separately from rollout progress", async () => {
  const store = await invite("market");
  await store.deploy("one");
  await store.deploy("two");
  const target = "3.1.0-restore";
  await publish(store, target);
  await local.advance("1 minute");
  await ada.run(() => site.system.data.projects.update(store.projectId, { newestRelease: 1 }));
  await give((await openRuntime(store, target)).id);
  await local.advance("2 minutes");
  expect((await release(target))?.sites).toMatchObject([
    { name: "market-site", status: "waiting", reason: null, trouble: "record-differs" },
  ]);
});

it("explains a skipped trial when the owner's deployment takes over and is refused", async () => {
  const club = await invite("club");
  await club.deploy("one");
  const build = await club.upload("two");
  const target = "3.2.0-trial";
  await publish(club, target);
  await local.advance("1 minute");
  const problem = "Two members have the same number.";
  let unavailable = true;
  const resume = intercept(({ url, headers }) => {
    if (!url.endsWith("/deploy/prepare") || headers.get("Pakshi-Version") !== target)
      return undefined;
    return unavailable
      ? new Response("Unavailable", { status: 503 })
      : Response.json({ refused: problem }, { status: 422 });
  });
  await tryOn((await openRuntime(club, target)).id, club);
  await local.advance("0 minutes");
  expect((await release(target))?.sites).toMatchObject([{ status: "waiting" }]);
  unavailable = false;
  await club.want(build);
  await local.advance("0 minutes");
  resume();
  expect((await release(target))?.sites).toMatchObject([
    {
      name: "club-site",
      current: cloud.engine.version,
      status: "skipped",
      reason: expect.stringContaining(problem),
      trouble: null,
    },
  ]);
  expect(await club.page()).toBe("one");
  const name = club.params.project;
  const commit = (await club.status()).refused?.commit ?? null;
  expect(await club.visitor.run(() => keepCurrent({ name, build, commit }))).toMatchObject({
    ok: true,
  });
  expect((await release(target))?.sites).toMatchObject([
    {
      current: cloud.engine.version,
      status: "skipped",
      reason: "The site kept its current Runtime.",
    },
  ]);
  await club.deploy("two");
  expect((await release(target))?.sites).toMatchObject([
    { current: target, status: "updated", reason: null, trouble: null },
  ]);
});

it("keeps an unconfirmed trial switch pending until the platform confirms the Runtime", async () => {
  const venue = await invite("venue");
  await venue.deploy("one");
  const current = await findRuntime(venue);
  const target = "2.3.0-trial";
  await publish(venue, target);
  await local.advance("1 minute");
  const resume = intercept(({ url, method }) =>
    method === "PUT" && url.includes("/namespaces/sites/scripts/")
      ? new Response("Bad gateway", { status: 502 })
      : undefined,
  );
  await tryOn((await openRuntime(venue, target)).id, venue);
  await local.advance("0 minutes");
  expect((await release(target))?.sites).toMatchObject([
    {
      name: "venue-site",
      current,
      status: "waiting",
      reason: expect.stringContaining("didn't confirm the switch"),
    },
  ]);
  resume();
  await local.advance("2 minutes");
  expect((await release(target))?.sites).toMatchObject([
    { name: "venue-site", current: target, status: "updated", reason: null },
  ]);
});

it("keeps the default and an active trial visible after newer Runtimes are published", async () => {
  const garden = await invite("garden");
  await garden.deploy("one");
  const target = "2.4.0-trial";
  await publish(garden, target);
  await local.advance("1 minute");
  await tryOn((await openRuntime(garden, target)).id, garden);
  await local.advance("1 minute");
  for (let i = 0; i < 20; i++) await publish(garden, `2.5.0-build.${i}`);
  await local.advance("1 minute");
  expect(await release(cloud.engine.version)).toMatchObject({ isForAll: true, sites: [] });
  expect(await release(target)).toMatchObject({
    isForAll: false,
    sites: [{ name: "garden-site", current: target, status: "updated" }],
  });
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
