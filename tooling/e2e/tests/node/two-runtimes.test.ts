import { expect, it, vi } from "vitest";

import { openRuntimes } from "./two-runtimes";

/** A site without the module is live, and the next release adds it. */
async function addModule() {
  const site = await openRuntimes({ first: false, second: true });
  const before = await site.prepare("first", false);
  await site.activate("first", before);
  return { ...site, before, added: await site.prepare("second", true) };
}

it("gives a release that comes right after another one the Runtime of now", async () => {
  const { prepare, activate, ask, added } = await addModule();
  await activate("second", added);
  const next = await prepare("second", true);
  expect(await ask(next)).toBe("second");
  await activate("second", next);
  expect(await ask(next)).toBe("second");
  expect(await ask(added)).toBe("second");
});

it("leaves visitors the module of a release that nobody has activated, while the next one is prepared", async () => {
  const { prepare, ask, added } = await addModule();
  expect(await ask(added)).toBe("second");
  await prepare("second", true);
  expect(await ask(added)).toBe("second");
});

it("does the job of a new release once the Runtime that knows it is live", async () => {
  const { activate, ask, jobsDone, added } = await addModule();
  await ask(added, { leavesJob: true });
  // The Runtime that is live wakes for it, and doesn't have the module.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  expect(await jobsDone()).toEqual([]);
  await activate("second", added);
  await vi.waitFor(async () => expect(await jobsDone()).toEqual(["second"]), {
    timeout: 45_000,
    interval: 1000,
  });
}, 60_000);

it("gives everybody the same Runtime after a rewind", async () => {
  const { activate, ask, prepare, switchTo } = await openRuntimes({
    first: true,
    second: true,
    third: true,
  });
  await activate("first", await prepare("first", true));
  const release = await prepare("second", true);
  await activate("second", release);
  await switchTo("third");
  expect(await ask(release)).toBe("third");
});
