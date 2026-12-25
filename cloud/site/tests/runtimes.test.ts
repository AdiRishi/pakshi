import { expect, it } from "vitest";

import { openPlatform } from "../src/platform";
import { site } from "../src/site";
import { invite, local } from "./cloud";

type Invited = Awaited<ReturnType<typeof invite>>;

/** Publishes a version as the operator's script does. One that needs newer sites works with none here. */
const publish = ({ visitor }: Invited, version: string, { works }: { readonly works: boolean }) =>
  visitor.run(async () => {
    const code = `export default class Runtime { fetch() {} queue() {} } // ${version}`;
    await openPlatform().publishRuntime({
      version,
      fingerprint: version,
      accepts: works ? { oldest: 1, newest: 1 } : { oldest: 98, newest: 99 },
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
  const [ana, ben] = [await invite("ana"), await invite("ben")];
  await ana.deploy("one");
  await ben.deploy("one");
  const first = (await ana.record())?.liveRuntime;
  expect(first).toMatch(/^1\.0\.0-/u);

  await publish(ana, "2.0.0-good", { works: true });
  await local.advance("2 minutes");
  await ana.deploy("two");
  expect((await ana.record())?.liveRuntime).toBe(first);

  const { id } = await openRuntime(ana, "2.0.0-good");
  await local.press("runtimes", "try", id, { projectId: ana.projectId });
  expect((await ana.record())?.liveRuntime).toBe("2.0.0-good");
  await local.advance("2 minutes");
  expect((await ana.record())?.liveRuntime).toBe("2.0.0-good");
  expect(await ana.page()).toBe("two");
  expect((await ben.record())?.liveRuntime).toBe(first);
  // It keeps what it tries, also when somebody deploys it.
  await ana.deploy("one");
  expect((await ana.record())?.liveRuntime).toBe("2.0.0-good");

  await local.press("runtimes", "release", id);
  await local.advance("2 minutes");
  expect((await ben.record())?.liveRuntime).toBe("2.0.0-good");
  expect(await ben.page()).toBe("one");
}, 60_000);

it("leaves a project as it was if a Runtime doesn't work, and stops after three", async () => {
  const people = await Promise.all(["cleo", "dan", "eva", "finn", "gus"].map(invite));
  const [cleo] = people;
  if (!cleo) throw new Error("Nobody came.");
  for (const person of people) await person.deploy("one");
  const before = (await cleo.record())?.liveRuntime;
  await publish(cleo, "3.0.0-bad", { works: false });
  await local.advance("2 minutes");
  const { id } = await openRuntime(cleo, "3.0.0-bad");
  await local.press("runtimes", "release", id);
  await local.advance("5 minutes");

  const records = await Promise.all(people.map(({ record }) => record()));
  expect(records.map((record) => record?.liveRuntime)).toEqual(people.map(() => before));
  expect(records.every((record) => record?.run === null && record.wantedRuntime === before)).toBe(
    true,
  );
  expect(await openRuntime(cleo, "3.0.0-bad")).toMatchObject({
    stopped: true,
    problem: expect.stringContaining("kept the version before"),
  });
  expect(await cleo.status()).toMatchObject({ refused: null, working: null });
  // Whoever deploys now isn't stopped by it.
  await cleo.deploy("two");
  expect(await cleo.page()).toBe("two");
}, 90_000);

it("gives no new Runtime to a project that is offline, and to it once it comes back", async () => {
  const hugo = await invite("hugo");
  await hugo.deploy("one");
  const before = (await hugo.record())?.liveRuntime;
  await publish(hugo, "4.0.0-good", { works: true });
  await local.advance("1 minutes");
  await local.press("projects", "suspend", hugo.projectId);
  await local.press("runtimes", "release", (await openRuntime(hugo, "4.0.0-good")).id);
  await local.advance("3 minutes");
  expect(await hugo.record()).toMatchObject({
    run: null,
    liveRuntime: before,
    refusedRuntime: null,
  });
  expect(await hugo.page()).toBeNull();

  await local.press("projects", "bring-back", hugo.projectId);
  await local.advance("3 minutes");
  expect((await hugo.record())?.liveRuntime).toBe("4.0.0-good");
  expect(await hugo.page()).toBe("one");
});
