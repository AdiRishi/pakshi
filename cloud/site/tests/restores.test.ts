import { commitMessageOf } from "@repo/cloud-contract";
import { expect, it, onTestFinished, vi } from "vitest";

import { addKey } from "../src/command/keys";
import { takeOver } from "../src/projects/transfer";
import { site } from "../src/site";
import { type Invited, invite, local, login } from "./cloud";

// This site is brought back from a backup, and projects have changed since.

type Record = NonNullable<Awaited<ReturnType<Invited["record"]>>>;

/** Makes the record of a project as it was at the time of a backup. */
const goBackTo = (
  { visitor, projectId }: Invited,
  { wantedBuildId, wantedRuntime, liveBuildId, liveRuntime, newestRelease, dataGoesAt }: Record,
  changes: Partial<Pick<Record, "run" | "progressAt" | "dataGoesAt" | "suspended">> = {},
) =>
  visitor.run(() =>
    site.system.data.projects.update(projectId, {
      wantedBuildId,
      wantedRuntime,
      liveBuildId,
      liveRuntime,
      newestRelease,
      dataGoesAt,
      suspended: false,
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
  const lastSign = new Date(Date.now() - 600_000);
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

  await local.press("projects", "write-down", freya.projectId);
  expect(await freya.status()).toMatchObject({ live: { release: 2 }, working: null });
  await freya.deploy("one");
  expect(await freya.page()).toBe("one");
});

it("deletes no project that was brought back, also if it is offline now", async () => {
  const [umar, tariq] = [await invite("umar"), await invite("tariq")];
  await umar.deploy("one");
  await tariq.deploy("one");
  await local.press("projects", "suspend", tariq.projectId);
  // Both were deleted at the time of the backup, and came back later.
  const dataGoesAt = new Date(Date.now() - 60_000);
  for (const person of [umar, tariq])
    await goBackTo(person, await recordOf(person), { dataGoesAt });
  await local.advance("61 minutes");
  expect(await umar.page()).toBe("one");
  for (const person of [umar, tariq])
    expect(await person.record()).toMatchObject({ run: null, trouble: expect.any(String) });

  await local.press("projects", "write-down", umar.projectId);
  await local.press("projects", "write-down", tariq.projectId);
  expect(await umar.record()).toMatchObject({ dataGoesAt: null, suspended: false });
  expect(await tariq.record()).toMatchObject({ dataGoesAt: null, suspended: true });
  await local.press("projects", "bring-back", tariq.projectId);
  expect(await tariq.page()).toBe("one");
});

it("notices a restore, and helps with what came after the backup", async () => {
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
  const rows = await local.report("cloudflare");
  expect(rows.filter((row) => row["projectId"] === projectId)).toEqual([
    {
      what: "No project has it",
      things: expect.stringMatching(/site wanda-site, .*online mark wanda-site/u),
      project: "wanda-site",
      projectId,
    },
  ]);
  expect(rows).toContainEqual(
    expect.objectContaining({ project: "vikram-site", things: "Visitors get release 2" }),
  );

  const id = restore?.id ?? "";
  await local.press("restores", "write-down-all", id);
  expect(await vikram.status()).toMatchObject({ live: { release: 2 } });
  await local.press("organizations", "take-from-cloudflare", wanda.organizationId, {
    name: "wanda-site",
    id: projectId,
  });
  expect(await wanda.status()).toMatchObject({ live: { release: 1 } });
  await wanda.deploy("two");
  expect(await wanda.page()).toBe("two");

  await local.press("restores", "tell-admins", id);
  await local.press("restores", "tell-admins", id).catch(() => {});
  const told = (await local.emails()).filter(
    ({ to, subject }) => to === "wanda@example.com" && subject.startsWith("Look at your people"),
  );
  expect(told).toEqual([
    expect.objectContaining({ text: expect.stringContaining("deploy keys that you ended") }),
  ]);
});

/** The site finds out by itself that its records are from before. */
const restoreEverything = async ({ visitor }: Invited) => {
  await local.advance("5 minutes");
  await visitor.run(() =>
    site.system.data.lastTime.update("only", { time: new Date("2026-12-01T09:00Z") }),
  );
  await local.advance("5 minutes");
};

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
  await ask((cloud) => cloud.transfer.offer({ params, payload: { email: "ines@example.com" } }));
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
  expect(await hugo.record()).toMatchObject({ offeredTo: null, trouble: expect.any(String) });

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
  await local.press("projects", "write-down", projectId);
  expect(await ask((cloud) => cloud.source.find({ params, payload: { release: null } }))).toEqual({
    release: 2,
    isLive: true,
    commit,
  });
});

it("gives a project to whoever had taken it over since the backup", async () => {
  const jules = await invite("jules");
  const { params, projectId, organizationId, visitor, accountId } = jules;
  await jules.deploy("one");
  const { until } = await jules.ask((cloud) =>
    cloud.transfer.offer({ params, payload: { email: "kaya@example.com" } }),
  );
  const kaya = await local.visitor({ email: "kaya@example.com" });
  const owner = await login(kaya, "a laptop");
  const status = ({ ask }: Pick<Invited, "ask">) =>
    ask((cloud) => cloud.project.status({ params }));
  await kaya.run(async () =>
    takeOver(await site.accounts.require(), params.project, {
      until,
      organizationId: null,
      keepsGiver: false,
    }),
  );
  const taken = await recordOf(jules);
  await visitor.run(async () => {
    await site.system.data.projects.update(projectId, { organizationId });
    await addKey({ id: projectId, name: params.project, organizationId }, "CI", accountId);
  });
  await expect(status(owner)).rejects.toThrow("You have no project");

  await local.press("projects", "move", projectId, { organizationId: taken.organizationId });
  expect(await status(owner)).toMatchObject({ live: { release: 1 } });
  await expect(status(jules)).rejects.toThrow("You have no project");
  expect(await visitor.run(() => site.system.data.deployKeys.count({ where: { projectId } }))).toBe(
    0,
  );
});
