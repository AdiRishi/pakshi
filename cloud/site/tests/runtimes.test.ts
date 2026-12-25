import { expect, it, onTestFinished, vi } from "vitest";

import { openPlatform } from "../src/platform";
import { site } from "../src/site";
import { invite, local } from "./cloud";

type Invited = Awaited<ReturnType<typeof invite>>;

/** Publishes a version as the operator's script does. Every build here has the format 1. */
const publish = ({ visitor }: Invited, version: string, accepts = { oldest: 1, newest: 1 }) =>
  visitor.run(async () => {
    const code = `export default class Runtime { fetch() {} queue() {} } // ${version}`;
    await openPlatform().publishRuntime({
      version,
      fingerprint: version,
      accepts,
      main: "worker.js",
      modules: [
        {
          name: "worker.js",
          content_type: "application/javascript+module",
          content_base64: btoa(code),
        },
      ],
      studio: [],
    });
  });

const openRuntime = async ({ visitor }: Invited, name: string) => {
  const runtime = await visitor.run(() => site.data.runtimes.get({ name }));
  if (!runtime) throw new Error(`The site doesn't know the Runtime ${name}.`);
  return runtime;
};

it("gives a new Runtime to a project to try, and to all once the operator says so", async () => {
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
  await local.press("runtimes", "try", id, { projectId: noor.projectId });
  expect((await noor.record())?.liveRuntime).toBe("2.0.0-good");
  await local.advance("2 minutes");
  expect((await noor.record())?.liveRuntime).toBe("2.0.0-good");
  expect(await noor.page()).toBe("two");
  expect((await milo.record())?.liveRuntime).toBe(first);
  // It keeps what it tries, also when somebody deploys it.
  await noor.deploy("one");
  expect((await noor.record())?.liveRuntime).toBe("2.0.0-good");

  await local.press("runtimes", "release", id);
  await local.advance("2 minutes");
  expect((await milo.record())?.liveRuntime).toBe("2.0.0-good");
  expect(await milo.page()).toBe("one");
}, 60_000);

/** What Cloudflare has for a project, whatever its record says. */
const findRuntime = async ({ visitor, projectId: id, params }: Invited) => {
  const found = await visitor.run(() => openPlatform().findLive({ id, name: params.project }));
  return found.status === "done" ? found.live?.runtime : null;
};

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
    return url.endsWith("/deploy/prepare") && headers.has("Pakshi-Candidate")
      ? Response.json({ refused: "This version is broken." }, { status: 422 })
      : works(input, init);
  });
  await local.advance("2 minutes");
  const { id } = await openRuntime(luca, "3.0.0-bad");
  await local.press("runtimes", "release", id);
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
  await local.advance("1 minutes");
  await local.press("projects", "suspend", greta.projectId);
  await local.press("runtimes", "release", (await openRuntime(greta, "4.0.0-good")).id);
  await local.advance("3 minutes");
  expect(await greta.record()).toMatchObject({
    run: null,
    liveRuntime: before,
    refusedRuntime: null,
  });
  expect(await greta.page()).toBeNull();

  await local.press("projects", "bring-back", greta.projectId);
  await local.advance("3 minutes");
  expect((await greta.record())?.liveRuntime).toBe("4.0.0-good");
  expect(await greta.page()).toBe("one");
});

it("skips projects whose release is too old for a version, and tells their admins once", async () => {
  const people = await Promise.all(["edith", "bruno", "clara", "dario"].map(invite));
  const [edith] = people;
  if (!edith) throw new Error("Nobody came.");
  for (const person of people) await person.deploy("one");
  const before = (await edith.record())?.liveRuntime;
  for (const version of ["5.0.0-new", "6.0.0-new"]) {
    await publish(edith, version, { oldest: 2, newest: 3 });
    await local.advance("1 minutes");
    const { id } = await openRuntime(edith, version);
    expect(await local.press("runtimes", "try", id, { projectId: edith.projectId })).toContain(
      "too old",
    );
    await local.press("runtimes", "release", id);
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
