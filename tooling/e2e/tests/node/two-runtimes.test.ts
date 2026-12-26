import { expect, it, vi } from "vitest";

import { openRuntimes } from "./two-runtimes";

/** A site without the module is live, and the next release adds it. */
async function addModule() {
  const site = await openRuntimes({ first: false, second: true });
  const before = await site.prepare("first", false);
  await site.activate(before);
  return { ...site, before, added: await site.prepare("second", true) };
}

it("gives a release that comes right after another one the Runtime of now", async () => {
  const { prepare, activate, ask, added } = await addModule();
  await activate(added);
  const next = await prepare("second", true);
  expect(await ask(next)).toBe("second");
  await activate(next);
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
  await activate(added);
  await vi.waitFor(async () => expect(await jobsDone()).toEqual(["second"]), { timeout: 10_000 });
});

it("goes back and forth between releases, each with its own Runtime", async () => {
  // The second release adds the module, and the third takes it out.
  const site = await openRuntimes({ first: false, second: true, third: false });
  const release = { first: 0, second: 0, third: 0 };
  for (const version of ["first", "second", "third"] as const) {
    release[version] = await site.prepare(version, version === "second");
    await site.activate(release[version]);
  }
  await site.activate(release.first);
  expect(await site.works(release.second)).toBe(true);
  await site.activate(release.second);
  expect(await site.ask(release.second)).toBe("second");
});

it("refuses a release whose Runtime is gone, if the live one lacks its module", async () => {
  const site = await openRuntimes({ first: true, second: false });
  const older = await site.prepare("first", true);
  // As if the script had lost the version of this release.
  await site.switchTo("second");
  expect(await site.works(older)).toBe(false);
});

it("makes the version live that a rollback has tested, also after a rewind", async () => {
  const site = await openRuntimes({ first: true, second: false });
  const older = await site.prepare("first", true);
  await site.activate(older);
  await site.switchTo("first");
  const newer = await site.prepare("second", false);
  await site.activate(newer);
  expect(await site.works(older)).toBe(true);
  await site.activate(older);
  expect(await site.ask(older)).toBe("first");
});

it("keeps the Runtime of the live release, however many others are prepared", async () => {
  const { activate, ask, prepare, added } = await addModule();
  await activate(added);
  for (let others = 0; others < 25; others += 1) await prepare("second", true);
  expect(await ask(added)).toBe("second");
});

it("keeps the jobs of a release while somebody goes back from it", async () => {
  const { activate, ask, jobs, jobsDone, before, added } = await addModule();
  await activate(added);
  await ask(added, { leavesJob: true });
  await activate(before);
  // The Runtime from before wakes, and doesn't know the job.
  await vi.waitFor(
    async () => expect(await jobs()).toEqual([{ attempts: 0, dueAt: Number.MAX_SAFE_INTEGER }]),
    { timeout: 10_000 },
  );
  await activate(added);
  await vi.waitFor(async () => expect(await jobsDone()).toEqual(["second"]), { timeout: 10_000 });
});

it("leaves the old site its module during a deployment that follows a rollback or a rewind", async () => {
  const site = await openRuntimes({ first: true, second: true, third: false });
  const first = await site.prepare("first", true);
  await site.activate(first);
  await site.activate(await site.prepare("second", true));
  await site.activate(first);
  await site.activate(await site.prepare("third", false));
  expect(await site.ask(first)).toBe("first");

  await site.switchTo("second");
  const next = await site.prepare("third", false);
  expect(await site.ask(first)).toBe("second");
  await site.activate(next);
  expect(await site.ask(first)).toBe("second");
});

it("leaves a job of a release that never goes live alone, and gives it to the next one", async () => {
  const { activate, ask, jobs, jobsDone, prepare, added } = await addModule();
  await ask(added, { leavesJob: true });
  // Nothing wakes for it, until a release is live that can do it.
  await vi.waitFor(
    async () => expect(await jobs()).toEqual([{ attempts: 0, dueAt: Number.MAX_SAFE_INTEGER }]),
    { timeout: 5000 },
  );
  const next = await prepare("second", true);
  await activate(next);
  await vi.waitFor(async () => expect(await jobsDone()).toEqual(["second"]), { timeout: 10_000 });
});

it("gives everybody the same Runtime after a rewind", async () => {
  const { activate, ask, prepare, switchTo } = await openRuntimes({
    first: true,
    second: true,
    third: true,
  });
  await activate(await prepare("first", true));
  const release = await prepare("second", true);
  await activate(release);
  await switchTo("third");
  expect(await ask(release)).toBe("third");
});
