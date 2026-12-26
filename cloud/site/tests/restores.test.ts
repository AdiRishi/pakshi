import { commitMessageOf } from "@repo/cloud-contract";
import { expect, inject, it, onTestFinished, vi } from "vitest";

import { limitAll, limitOne } from "../src/installation/limits";
import { findDifferences, markDifferences, writeDownAll } from "../src/installation/reconcile";
import { tellLeads } from "../src/installation/restores";
import { addFromCloudflare } from "../src/installation/write-down";
import { openProjectFor } from "../src/people/people";
import { site } from "../src/site";
import { invite, type Invited, local, openInstallation } from "./cloud";

// This site is brought back from a backup, and projects have changed since.

type Record = NonNullable<Awaited<ReturnType<Invited["record"]>>>;

/** Makes the record of a project as it was at the time of a backup. */
const goBackTo = (
  { visitor, projectId }: Invited,
  { wantedBuildId, wantedRuntime, liveBuildId, liveRuntime, newestRelease, dataGoesAt }: Record,
  changes: Partial<Pick<Record, "run" | "progressAt" | "dataGoesAt" | "takenOffline">> = {},
) =>
  visitor.run(() =>
    site.system.data.projects.update(projectId, {
      wantedBuildId,
      wantedRuntime,
      liveBuildId,
      liveRuntime,
      newestRelease,
      dataGoesAt,
      takenOffline: false,
      ...changes,
    }),
  );

const recordOf = async ({ record }: Invited) => {
  const found = await record();
  if (!found) throw new Error("The project has no record.");
  return found;
};

it("follows no run of an old record, and lets people deploy once it is up to date", async () => {
  const freya = await invite("freya");
  await freya.deploy("one");
  const old = await recordOf(freya);
  await freya.deploy("two");
  // The backup is from the middle of the first deployment.
  const lastSign = await freya.visitor.run(() => new Date(site.now().getTime() - 600_000));
  const first = { ...old, liveBuildId: null, liveRuntime: null, newestRelease: 0 };
  await goBackTo(freya, first, { run: "old", progressAt: lastSign });
  await local.advance("2 minutes");
  expect(await freya.page()).toBe("two");
  expect(await freya.record()).toMatchObject({ run: null, trouble: expect.any(String) });

  const build = await freya.deploy("one");
  expect(await freya.page()).toBe("two");
  expect((await freya.status()).refused).toEqual({
    build,
    reason: expect.stringContaining("brought back from a backup"),
  });

  await freya.keepLive();
  expect(await freya.status()).toMatchObject({ live: { release: 2 }, working: null });
  await freya.deploy("one");
  expect(await freya.page()).toBe("one");
});

it("deletes no project that was brought back, also if it is offline now", async () => {
  const [umar, tariq] = [await invite("umar"), await invite("tariq")];
  await umar.deploy("one");
  await tariq.deploy("one");
  await tariq.takeOffline();
  // Both were deleted at the time of the backup, and came back later.
  const dataGoesAt = await umar.visitor.run(() => new Date(site.now().getTime() - 60_000));
  for (const person of [umar, tariq])
    await goBackTo(person, await recordOf(person), { dataGoesAt });
  await local.advance("61 minutes");
  expect(await umar.page()).toBe("one");
  for (const person of [umar, tariq])
    expect(await person.record()).toMatchObject({ run: null, trouble: expect.any(String) });

  await umar.keepLive();
  await tariq.keepLive();
  expect(await umar.record()).toMatchObject({ dataGoesAt: null, takenOffline: false });
  expect(await tariq.record()).toMatchObject({ dataGoesAt: null, takenOffline: true });
  await tariq.bringBack();
  expect(await tariq.page()).toBe("one");
});

it("notices a restore, and helps with what came after the backup", async () => {
  const { visitor: ada, by } = await openInstallation();
  const [wanda, vikram, ursula] = await Promise.all(["wanda", "vikram", "ursula"].map(invite));
  if (!wanda || !vikram || !ursula) throw new Error("Somebody is missing.");
  await wanda.deploy("one");
  await vikram.deploy("one");
  await ursula.deploy("one");
  const old = await recordOf(vikram);
  await vikram.deploy("two");
  await goBackTo(vikram, old);
  const { visitor, projectId } = wanda;
  await visitor.run(async () => {
    await site.system.data.projects.update(projectId, {
      wantedBuildId: null,
      liveBuildId: null,
      refusedBuildId: null,
    });
    await site.system.data.projects.delete(projectId, { forever: true });
    await site.system.data.lastTime.update("only", { time: new Date("2026-12-01T09:00Z") });
  });

  await local.advance("5 minutes");
  const [restore] = (await visitor.run(() => site.system.data.restores.list({ limit: 1 }))).items;
  expect(restore).toMatchObject({ from: new Date("2026-12-01T09:00Z"), toldAt: null });
  expect((await vikram.record())?.trouble).toEqual(expect.any(String));
  expect((await ursula.record())?.trouble).toBeNull();
  const found = await ada.run(findDifferences);
  expect(found.filter((one) => one.kind === "unknown" && one.projectId === projectId)).toEqual([
    {
      kind: "unknown",
      name: "wanda-site",
      projectId,
      things: expect.arrayContaining(["site wanda-site", "online mark wanda-site"]),
    },
  ]);
  expect(found).toContainEqual(
    expect.objectContaining({ kind: "behind", name: "vikram-site", release: 2 }),
  );

  const actor = await by();
  await ada.run(() => writeDownAll(actor));
  expect(await vikram.status()).toMatchObject({ live: { release: 2 } });
  await ada.run(() =>
    addFromCloudflare(actor, wanda.teamId, { name: "wanda-site", id: projectId }),
  );
  expect(await wanda.status()).toMatchObject({ live: { release: 1 } });
  await wanda.deploy("two");
  expect(await wanda.page()).toBe("two");

  for (const _ of [1, 2]) await ada.run(async () => restore && tellLeads(restore));
  const told = (await local.emails()).filter(
    ({ to, subject }) => to === "wanda@example.com" && subject.startsWith("Look at your people"),
  );
  expect(told).toEqual([
    expect.objectContaining({ text: expect.stringContaining("deploy keys that somebody ended") }),
  ]);
});

/** What the edge reads. Only this file writes it, because all test files share one directory. */
const readAtEdge = async () => {
  const answer = await fetch(new URL("/limits", inject("cloud").address));
  return answer.json();
};

/** The site finds out by itself that its records are from before. */
const restoreEverything = async ({ visitor }: Invited) => {
  await local.advance("5 minutes");
  await visitor.run(() =>
    site.system.data.lastTime.update("only", { time: new Date("2026-12-01T09:00Z") }),
  );
  await local.advance("5 minutes");
};

it("tells the edge how many emails each site may send, and again after a restore", async () => {
  const lena = await invite("lena");
  const { visitor: ada, by, id } = await openInstallation();
  const administrator = await by();
  await ada.run(() => limitAll(administrator, 500));
  const own = (emailsADay: number | null) =>
    ada.run(async () =>
      limitOne(await openProjectFor({ id }, "lena-site", "administrator"), emailsADay),
    );
  await own(3000);
  const before = { forAll: 500, sites: [{ name: "lena-site", emailsADay: 3000 }] };
  expect(await readAtEdge()).toEqual(before);
  await own(null);
  expect(await readAtEdge()).toEqual({ forAll: 500, sites: [] });

  await ada.run(() => site.system.data.projects.update(lena.projectId, { emailsADay: 3000 }));
  await restoreEverything(lena);
  expect(await readAtEdge()).toEqual(before);
});

it("republishes saved email limits on the next comparison even without a restore", async () => {
  const nora = await invite("nora");
  await nora.visitor.run(async () => {
    await site.system.data.projects.update(nora.projectId, { emailsADay: 7 });
    await markDifferences();
  });
  expect(await readAtEdge()).toMatchObject({
    sites: expect.arrayContaining([{ name: "nora-site", emailsADay: 7 }]),
  });
});

it("notices that its records are from some minutes ago", async () => {
  const operator = await local.visitor();
  const readTime = () =>
    operator.run(
      async () => (await site.system.data.lastTime.get({ id: "only" }))?.time ?? site.now(),
    );
  const countRestores = () => operator.run(() => site.system.data.restores.count());
  await local.advance("6 minutes");
  const [earlier, before] = [await readTime(), await countRestores()];
  await local.advance("2 minutes");
  await operator.run(() => site.system.data.lastTime.update("only", { time: earlier }));
  await local.advance("2 minutes");
  expect(await countRestores()).toBe(before + 1);
});

it("ends the previews and offers that an old record has wrong, and finds the source", async () => {
  const hugo = await invite("hugo");
  const { params, ask, visitor, projectId } = hugo;
  await hugo.deploy("one");
  const old = await recordOf(hugo);
  const build = await hugo.deploy("two");
  const { address } = await ask((cloud) => cloud.project.preview({ params, payload: { build } }));
  await invite("inka");
  await ask((cloud) => cloud.transfer.start({ params, payload: { team: "Team of inka" } }));
  await goBackTo(hugo, old);
  await visitor.run(async () => {
    const none = { previewAddress: null, previewBuildId: null, previewUntil: null };
    await site.system.data.projects.update(projectId, none);
    // The builds that came later aren't in the backup.
    const builds = await site.system.data.builds.all({ where: { projectId, hash: build } });
    for (const { id } of builds) await site.system.data.builds.delete(id, { forever: true });
  });
  await restoreEverything(hugo);
  await local.advance("6 minutes");
  expect((await fetch(address)).ok).toBe(false);
  expect(await hugo.record()).toMatchObject({ offeredToId: null, trouble: expect.any(String) });

  const commit = "d".repeat(40);
  const tree = { treeHash: "e".repeat(40), parents: [], committedAt: 1 };
  const works = globalThis.fetch;
  onTestFinished(() => void vi.stubGlobal("fetch", works));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(new Request(input, init).url);
    const result = pathname.endsWith(`/repos/${projectId}/refs`)
      ? { refs: [{ name: "refs/heads/main", hash: commit }] }
      : pathname.endsWith(`/commit/${commit}`)
        ? { ...tree, message: commitMessageOf(build) }
        : null;
    return result ? Response.json({ success: true, errors: [], result }) : works(input, init);
  });
  await hugo.keepLive();
  expect(await ask((cloud) => cloud.source.find({ params, payload: { release: null } }))).toEqual({
    release: 2,
    isLive: true,
    commit,
  });
});
