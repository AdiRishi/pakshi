import { assert, expect, it, type TestContext } from "vitest";

import { openRuntimes } from "../../node/two-runtimes";

/** A site without the module is live, and the next release adds it. */
async function addModule(context: TestContext, { manualJobs = false } = {}) {
  const site = await openRuntimes(context, { first: false, second: true }, { manualJobs });
  const before = await site.prepare("first", false);
  await site.activate(before);
  return { ...site, before, added: await site.prepare("second", true) };
}

it("gives a release that comes right after another one the Runtime of now", async (context) => {
  const { prepare, activate, ask, added } = await addModule(context);
  await activate(added);
  const next = await prepare("second", true);
  expect(await ask(next)).toBe("second");
  await activate(next);
  expect(await ask(next)).toBe("second");
  expect(await ask(added)).toBe("second");
});

it("leaves visitors the module of a release that nobody has activated, while the next one is prepared", async (context) => {
  const { prepare, ask, added } = await addModule(context);
  expect(await ask(added)).toBe("second");
  await prepare("second", true);
  expect(await ask(added)).toBe("second");
});

it("runs a prepared release's job once its module goes live", async (context) => {
  const { activate, ask, settle, works, before, added } = await addModule(context, {
    manualJobs: true,
  });
  expect(await ask(added, "queue")).toBe("second");
  await settle();
  expect(await works(before)).toBe(true);
  expect(await ask(added, "deliveries")).toEqual([]);

  await activate(added);
  await settle();
  expect(await ask(added, "deliveries")).toEqual([{ runtime: "second", release: added }]);
});

it("runs a waiting job on the restored release even with a newer Runtime available", async (context) => {
  // The second release adds the module, and the third takes it out.
  const site = await openRuntimes(context, { first: false, second: true, third: false });
  const release = { first: 0, second: 0, third: 0 };
  for (const version of ["first", "second", "third"] as const) {
    release[version] = await site.prepare(version, version === "second");
    await site.activate(release[version]);
  }
  await site.activate(release.first);
  expect(await site.works(release.second)).toBe(true);
  expect(await site.ask(release.second, "queue")).toBe("second");
  await site.activate(release.second);
  await expect
    .poll(() => site.ask(release.second, "deliveries"))
    .toEqual([{ runtime: "second", release: release.second }]);
});

it("refuses a release whose Runtime is gone, if the live one lacks its module", async (context) => {
  const site = await openRuntimes(context, { first: true, second: false });
  const older = await site.prepare("first", true);
  // As if the script had lost the version of this release.
  await site.switchTo("second");
  expect(await site.works(older)).toBe(false);
});

it("makes the version live that a rollback has tested, also after a rewind", async (context) => {
  const site = await openRuntimes(context, { first: true, second: false });
  const older = await site.prepare("first", true);
  await site.activate(older);
  await site.switchTo("first");
  const newer = await site.prepare("second", false);
  await site.activate(newer);
  expect(await site.works(older)).toBe(true);
  await site.activate(older);
  expect(await site.ask(older)).toBe("first");
});

it("keeps the Runtime of the live release, however many others are prepared", async (context) => {
  const { activate, ask, prepare, added } = await addModule(context);
  await activate(added);
  for (let others = 0; others < 25; others += 1) await prepare("second", true);
  expect(await ask(added)).toBe("second");
});

it("lets staff retry a queued delivery after a removed module returns", async (context) => {
  const site = await openRuntimes(
    context,
    { first: true, removed: false, back: true },
    { manualJobs: true },
  );
  const first = await site.prepare("first", true);
  await site.activate(first);
  await site.activate(await site.prepare("removed", false));
  // A visitor still reached the previous Worker after the switch.
  expect(await site.ask(first, "queue")).toBe("first");
  await site.settle();
  const problem = (await site.staff.call("attention.list", {})).find((item) => item.failedJobs);
  assert.isDefined(problem?.failedJobs);
  expect(problem.detail).toContain("acme-follow.tell");
  expect(problem.failedJobs.canRunAgain).toBe(true);

  const back = await site.prepare("back", true);
  await site.activate(back);
  await site.staff.call("jobs.run_again", { ids: problem.failedJobs.ids });
  await site.settle();
  expect(await site.ask(back, "deliveries")).toEqual([{ runtime: "back", release: back }]);
});

it("keeps the original job format when staff retry a delivery on an incompatible release", async (context) => {
  const site = await openRuntimes(
    context,
    { first: true, changed: { payloadVersion: "v2" } },
    { manualJobs: true },
  );
  const first = await site.prepare("first", true);
  await site.activate(first);
  const changed = await site.prepare("changed", true);
  await site.activate(changed);
  await site.ask(first, "queue");
  await site.settle();

  const retry = async () => {
    const problem = (await site.staff.call("attention.list", {})).find((item) => item.failedJobs);
    assert.isDefined(problem?.failedJobs);
    await site.staff.call("jobs.run_again", { ids: problem.failedJobs.ids });
    await site.settle();
  };
  await retry();
  expect(await site.ask(changed, "deliveries")).toEqual([]);
  await site.activate(first);
  await retry();
  expect(await site.ask(first, "deliveries")).toEqual([{ runtime: "first", release: first }]);
});

it("refuses a rollback until the live module has delivered its pending work", async (context) => {
  const { activate, ask, settle, works, before, added } = await addModule(context, {
    manualJobs: true,
  });
  await activate(added);
  expect(await works(before)).toBe(true);
  expect(await ask(added, "queue")).toBe("second");
  expect(await works(before)).toBe(false);
  await expect(activate(before)).rejects.toThrow(/422.*acme-follow.tell/u);
  await settle();
  expect(await ask(added, "deliveries")).toEqual([{ runtime: "second", release: added }]);
  expect(await works(before)).toBe(true);
  await activate(before);
});

it("blocks an upgrade that cannot read the queued payload even if the job name matches", async (context) => {
  const site = await openRuntimes(
    context,
    { first: true, changed: { payloadVersion: "v2" } },
    { manualJobs: true },
  );
  const first = await site.prepare("first", true);
  await site.activate(first);
  const changed = await site.prepare("changed", true);
  expect(await site.works(changed)).toBe(true);
  await site.ask(first, "queue");
  await expect(site.activate(changed)).rejects.toThrow(/422.*acme-follow.tell/u);
  await site.settle();
  expect(await site.ask(first, "deliveries")).toEqual([{ runtime: "first", release: first }]);
  await site.activate(changed);
});

it("leaves the old site its module during a deployment that follows a rollback or a rewind", async (context) => {
  const site = await openRuntimes(context, { first: true, second: true, third: false });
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

it("runs a skipped release's job once on the next release with the module", async (context) => {
  const { activate, ask, settle, prepare, added } = await addModule(context, { manualJobs: true });
  expect(await ask(added, "queue")).toBe("second");
  await settle();
  expect(await ask(added, "deliveries")).toEqual([]);

  const next = await prepare("second", true);
  await activate(next);
  await settle();
  expect(await ask(next, "deliveries")).toEqual([{ runtime: "second", release: next }]);
});

it("gives everybody the same Runtime after a rewind", async (context) => {
  const { activate, ask, prepare, switchTo } = await openRuntimes(context, {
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

it("reports a late delivery after rollback when the next release still lacks its module", async (context) => {
  const { activate, ask, settle, works, prepare, staff, before, added } = await addModule(context, {
    manualJobs: true,
  });
  await activate(added);
  await activate(before);
  expect(await ask(added, "queue")).toBe("second");
  await settle();

  const next = await prepare("first", false);
  expect(await works(next)).toBe(true);
  await activate(next);
  await settle();
  const problem = (await staff.call("attention.list", {})).find((item) => item.failedJobs);
  assert.isDefined(problem?.failedJobs);
  expect(problem.detail).toContain("acme-follow.tell");
  const repaired = await prepare("second", true);
  await activate(repaired);
  await staff.call("jobs.run_again", { ids: problem.failedJobs.ids });
  await settle();
  expect(await ask(repaired, "deliveries")).toEqual([{ runtime: "second", release: repaired }]);
});
