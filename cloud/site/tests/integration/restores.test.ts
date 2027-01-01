import { commitMessageOf } from "@repo/cloud-contract";
import { env } from "cloudflare:workers";
import type { TestVisitor } from "pakshi/testing";
import { expect, it, vi } from "vitest";
import { z } from "zod";

import { markDifferences } from "../../src/installation/reconcile";
import { lookForRestore } from "../../src/installation/restores";
import { readAllowances, reviewAllowances, applyAllowances } from "../../src/pages/allowances";
import { chooseLanguage } from "../../src/pages/frame";
import {
  adoptSite,
  bringInLine,
  compareNow,
  keepLive,
  openInstallation as overview,
  readDeeds,
  repairAll,
} from "../../src/pages/installation";
import { openOffer, openSite, readReleases } from "../../src/pages/site";
import { openSiteUsage } from "../../src/pages/usage";
import { words } from "../../src/screens/site/words";
import { site } from "../../src/site";
import {
  give,
  intercept,
  invite,
  type Invited,
  local,
  openInstallation,
  reviewOffer,
} from "../cloud";
import { draw } from "../draw";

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
  expect(await freya.visitor.run(() => openSite({ name: "freya-site" }))).toMatchObject({
    working: null,
    trouble: expect.any(String),
  });

  const build = await freya.deploy("one");
  expect(await freya.page()).toBe("two");
  expect((await freya.status()).refused).toMatchObject({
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
    expect(await person.visitor.run(() => openSite({ name: person.params.project }))).toMatchObject(
      { working: null, trouble: expect.any(String) },
    );

  await umar.keepLive();
  await tariq.keepLive();
  expect(await umar.status()).toMatchObject({ dataGoesAt: null, takenOffline: null });
  expect(await tariq.status()).toMatchObject({
    dataGoesAt: null,
    takenOffline: expect.any(Object),
  });
  expect(await tariq.page()).toBeNull();
  await tariq.bringBack();
  expect(await tariq.page()).toBe("one");
});

/** The line of a site under what needs an operator, who can't open the site itself. */
async function expectRepairs(
  operator: TestVisitor,
  name: string,
  quoted: readonly ("keepLive" | "makeAgain")[],
) {
  await expect(operator.run(() => openSite({ name }))).rejects.toMatchObject({ isNotFound: true });
  for (const language of ["fr", "en"] as const) {
    await operator.run(() => chooseLanguage({ language }));
    const line = await lineOf(operator, name);
    const { keepLive: keep, makeAgain: apply } = words[language];
    const labels = Array.from(line.matchAll(/&quot;(.+?)&quot;/gu), ([, label]) => label);
    expect(labels).toEqual(quoted.map((repair) => words[language][repair]));
    const buttons = Array.from(line.matchAll(/<button[^>]*aria-label="(.+?)"/gu), ([, one]) => one);
    expect(buttons).toEqual([`${keep}: ${name}`, `${apply}: ${name}`]);
    expect(line).not.toContain("href=");
  }
}

/** The first line about a site on the page of the installation. */
async function lineOf(operator: TestVisitor, name: string) {
  const { html } = await draw(operator, "/installation");
  return html.split("<li").find((line) => line.includes(`>${name}<`)) ?? "";
}

it("finishes an interrupted restore without cancelling a replacement transfer", async () => {
  const { visitor: ada } = await openInstallation();
  const [tea, coffee, owner] = [await invite("tea"), await invite("coffee"), await invite("owner")];
  const offer = ({ ask, params }: Invited) =>
    ask((cloud) =>
      cloud.transfer.start({ params, payload: { organization: "Organization of owner" } }),
    );
  await tea.deploy("one");
  const old = await recordOf(tea);
  await offer(tea);
  await offer(coffee);
  const from = await ada.run(async () => site.now());
  await tea.deploy("two");
  await local.advance("2 minutes");
  await goBackTo(tea, old);
  await ada.run(() => site.system.data.lastTime.update("only", { time: from }));

  const write = env.ENGINE.noteTime;
  const lost = new Error("Lost the reply after saving the clock");
  using clock = vi.spyOn(env.ENGINE, "noteTime");
  clock.mockImplementationOnce(async (time) => {
    await write(time);
    throw lost;
  });
  await expect(ada.run(lookForRestore)).rejects.toThrow(lost);
  await offer(coffee);
  const replacement = await reviewOffer(owner, coffee);

  const unavailable = new Error("Inventory unavailable");
  using inventory = vi.spyOn(env.ENGINE, "reconcile");
  inventory.mockRejectedValue(unavailable);
  await expect(ada.run(lookForRestore)).rejects.toThrow(unavailable);
  expect((await tea.visitor.run(() => openSite({ name: "tea-site" }))).offer).toBeNull();
  expect(await reviewOffer(owner, coffee)).toEqual(replacement);

  await offer(tea);
  const fresh = await reviewOffer(owner, tea);
  await local.advance("6 minutes");
  inventory.mockRestore();
  expect(await ada.run(() => compareNow())).toMatchObject({
    ok: true,
    value: {
      found: expect.arrayContaining([
        expect.objectContaining({ kind: "behind", name: "tea-site" }),
      ]),
    },
  });
  await local.advance("6 minutes");
  const { restores, troubled } = await ada.run(() => overview());
  expect(restores.filter((restore) => restore.from?.getTime() === from.getTime())).toHaveLength(1);
  expect(troubled.map(({ name }) => name)).toContain("tea-site");
  expect(await reviewOffer(owner, tea)).toEqual(fresh);
  expect(await reviewOffer(owner, coffee)).toEqual(replacement);
});

it("recovers a missing site and a newer release after an installation restore", async () => {
  const { visitor: ada } = await openInstallation();
  // Once a minute, the site notes the time that a restore takes back.
  await local.advance("1 minute");
  const [wanda, vikram, ursula] = await Array.fromAsync(["wanda", "vikram", "ursula"], (name) =>
    invite(name),
  );
  if (!wanda || !vikram || !ursula) throw new Error("Somebody is missing.");
  await wanda.deploy("one");
  await vikram.deploy("one");
  await ursula.deploy("one");
  const old = await recordOf(vikram);
  await vikram.deploy("two");
  await goBackTo(vikram, old);
  const { visitor, projectId } = wanda;
  const original = await wanda.assignment({ ownership: 0 });
  expect.assert(original);
  await visitor.run(async () => {
    await site.system.data.projects.update(projectId, {
      wantedBuildId: null,
      liveBuildId: null,
      refusedBuildId: null,
    });
    await site.system.data.projects.delete(projectId, { forever: true });
    await site.system.data.projectOwnerships.delete(original.id, { forever: true });
    await site.system.data.lastTime.update("only", { time: new Date("2026-12-01T09:00Z") });
  });

  await local.advance("5 minutes");
  const [restore] = (await ada.run(() => overview())).restores;
  expect(restore).toMatchObject({ from: new Date("2026-12-01T09:00Z"), toldAt: null });
  const earlier = () =>
    ada.run(() =>
      env.ENGINE.updateUsageOwner(
        {
          projectId,
          organizationId: wanda.organizationId,
          ownership: 0,
          since: original.since,
        },
        { kind: "register" },
      ),
    );
  expect(await earlier()).toBeNull();
  await expectRepairs(ada, "vikram-site", ["keepLive", "makeAgain"]);
  expect((await ursula.visitor.run(() => openSite({ name: "ursula-site" }))).trouble).toBeNull();
  const comparison = await ada.run(() => compareNow());
  if (!comparison.ok) throw new Error(comparison.message);
  const { found } = comparison.value;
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

  expect(await ada.run(() => repairAll())).toMatchObject({ ok: true });
  expect(await vikram.status()).toMatchObject({ live: { release: 2 } });
  expect(
    await ada.run(() =>
      adoptSite({ organization: wanda.organizationId, name: "wanda-site", id: projectId }),
    ),
  ).toMatchObject({ ok: true });
  expect(await wanda.assignment({ ownership: 0 })).toMatchObject({
    organizationId: wanda.organizationId,
    until: null,
  });
  expect(await wanda.assignment({ at: original.since })).toBeNull();
  expect(await earlier()).toBeNull();
  await give(wanda.visitor, wanda.params.project, ["site.read", "releases.deploy"]);
  expect(await wanda.status()).toMatchObject({ live: { release: 1 } });
  await wanda.deploy("two");
  expect(await wanda.page()).toBe("two");
});

it("keeps a repair of all records open in the history until every record is right", async () => {
  const { visitor: ada } = await openInstallation();
  const olga = await invite("olga");
  await olga.deploy("one");
  const old = await recordOf(olga);
  await olga.deploy("two");
  await goBackTo(olga, old);
  const lastRepair = async () =>
    (await ada.run(() => readDeeds({ search: null, area: "installation" }))).items.find(
      ({ what, project }) => what === "records.repaired" && project === null,
    );

  const recover = intercept(({ url }) =>
    url.includes("/dispatch/namespaces") ? new Response("no", { status: 503 }) : undefined,
  );
  await ada.run(() => repairAll()).catch(() => null);
  expect(await lastRepair()).toMatchObject({ state: "failed" });
  recover();

  await olga.visitor.run(() =>
    site.system.data.projects.update(olga.projectId, { run: "busy", progressAt: site.now() }),
  );
  expect(await ada.run(() => repairAll())).toMatchObject({
    ok: true,
    value: { problems: [{ name: "olga-site" }] },
  });
  expect(await lastRepair()).toMatchObject({ state: "failed" });
  await olga.visitor.run(() =>
    site.system.data.projects.update(olga.projectId, { run: null, progressAt: null }),
  );
  expect(await ada.run(() => repairAll())).toMatchObject({ ok: true, value: { problems: [] } });
  expect(await lastRepair()).toMatchObject({ state: "done" });
});

it("leaves a release alone that came online while all records were being compared", async () => {
  const { visitor: ada } = await openInstallation();
  const piet = await invite("piet");
  await piet.deploy("one");
  const old = await recordOf(piet);
  await piet.deploy("two");
  await goBackTo(piet, old);
  const hotfix = piet.saved(await piet.upload("mail"));
  const { reconcile } = env.ENGINE;
  using comparing = vi.spyOn(env.ENGINE, "reconcile");
  comparing.mockImplementationOnce(async (projects) => {
    const found = await reconcile(projects);
    // Somebody repairs this record and deploys before the repair of all of them gets to it.
    await piet.keepLive();
    await piet.ask((cloud) => cloud.project.deploy({ params: piet.params, payload: hotfix }));
    await local.advance("0 minutes");
    return found;
  });
  const repaired = await ada.run(() => repairAll());
  expect(repaired).toMatchObject({ ok: true, value: { problems: [{ name: "piet-site" }] } });
  expect(await piet.page()).toBe("mail");
  expect(await piet.status()).toMatchObject({ live: { build: hotfix.build }, working: null });
  const { items } = await piet.visitor.run(() =>
    readReleases({ name: piet.params.project, cursor: null }),
  );
  expect(items.map(({ number, build }) => [number, build === hotfix.build])).toEqual([
    [3, true],
    [2, false],
    [1, false],
  ]);
  const { items: lines } = await ada.run(() => readDeeds({ search: null, area: "installation" }));
  expect(
    lines.find(({ what, project }) => what === "records.repaired" && project === null),
  ).toMatchObject({ state: "failed" });
});

it("repairs a mismatched Runtime, and then a missing one, through the administrator's deployment action", async () => {
  const { visitor } = await openInstallation();
  const tea = await invite("marigold");
  const name = tea.params.project;
  await tea.deploy("one");
  const send = globalThis.fetch;
  const uploads: { url: string; headers: Headers; body: ArrayBuffer }[] = [];
  let status: Request | undefined;
  intercept(async (request) => {
    if (request.url.endsWith(name + "--pakshi") && request.method === "PUT")
      uploads.push({
        url: request.url,
        headers: request.headers,
        body: await request.clone().arrayBuffer(),
      });
    if (request.url.endsWith(name + "--studio.sites.example/deploy/status"))
      status = request.clone();
    return undefined;
  });
  for (const value of ["first", "second"]) {
    await tea.ask((cloud) =>
      cloud.secrets.set({
        params: { ...tea.params, name: "CRM_KEY" },
        payload: { reader: "runtime", value },
      }),
    );
    await local.advance("0 minutes");
  }
  const [late] = uploads;
  if (!late || !status) throw new Error("Missing Runtime upload or status request.");
  const readWorker = async (request: Request) => {
    const response = await send(request.clone());
    return z.object({ worker: z.string() }).parse(await response.json()).worker;
  };
  const current = await readWorker(status);
  expect(current).toBeTruthy();
  expect((await send(late.url, { method: "PUT", headers: late.headers, body: late.body })).ok).toBe(
    true,
  );
  expect(await readWorker(status)).not.toBe(current);
  await visitor.run(markDifferences);
  const rolloutSite = async () =>
    (await visitor.run(() => overview())).versions
      .find(({ isForAll }) => isForAll)
      ?.sites.find((row) => row.name === name);
  expect(await rolloutSite()).toMatchObject({
    status: "updated",
    reason: null,
    trouble: "runtime-differs",
  });
  const differences = async () => {
    const answer = await visitor.run(() => compareNow());
    if (!answer.ok) throw new Error(answer.message);
    return answer.value.found.filter((one) => "name" in one && one.name === name);
  };
  expect(await differences()).toEqual([{ kind: "runtime", name, working: false }]);
  expect(await visitor.run(() => repairAll())).toMatchObject({ ok: true });
  const keep = await visitor.run(() => keepLive({ name }));
  await expectRepairs(visitor, name, ["makeAgain"]);
  expect(keep).toMatchObject({ ok: false, code: "runtime_differs" });
  expect(await visitor.run(() => bringInLine({ name }))).toMatchObject({ ok: true });
  await local.advance("0 minutes");
  expect(await readWorker(status)).toBe(current);
  expect(await differences()).toEqual([]);
  expect(await rolloutSite()).toMatchObject({ status: "updated", trouble: null });

  expect((await send(late.url, { method: "DELETE", headers: late.headers })).ok).toBe(true);
  await visitor.run(markDifferences);
  expect(await differences()).toEqual([
    { kind: "missing", name, things: ["runtime"], working: false },
  ]);
  await expectRepairs(visitor, name, ["makeAgain"]);
  expect(await visitor.run(() => bringInLine({ name }))).toMatchObject({ ok: true });
  await local.advance("0 minutes");
  expect(await differences()).toEqual([]);
  expect(await tea.page()).toBe("one");
});

/** The site finds out by itself that its records are from before. */
const restoreEverything = async ({ visitor }: Invited) => {
  await local.advance("5 minutes");
  await visitor.run(() =>
    site.system.data.lastTime.update("only", { time: new Date("2026-12-01T09:00Z") }),
  );
  await local.advance("5 minutes");
};

it("keeps reviewed mail settings when a restored console repeats the import", async () => {
  const digest = await invite("digest");
  await digest.deploy("one");
  const { visitor: admin } = await openInstallation();
  const read = () => admin.run(() => readAllowances({ meter: "notice" }));
  const current = await read();
  const review = await admin.run(() =>
    reviewAllowances({
      meter: "notice",
      kind: "exception",
      projectId: digest.projectId,
      site: 17,
      reason: "January sale",
      revision: current.revision,
    }),
  );
  expect.assert(review.ok);
  expect(
    await admin.run(() => applyAllowances({ meter: "notice", token: review.value.token })),
  ).toMatchObject({ ok: true, value: { kind: "applied" } });
  await admin.run(async () => {
    await site.system.data.projects.update(digest.projectId, { emailsADay: 7 });
    await site.system.data.limits.update("only", { imported: false });
  });
  await restoreEverything(digest);
  await digest.deploy("two");
  const report = await digest.visitor.run(() =>
    openSiteUsage({ name: digest.params.project, days: 1 }),
  );
  expect(report?.mail).toContainEqual(expect.objectContaining({ meter: "notice", remaining: 17 }));
  expect((await read()).policy.exceptions).toContainEqual({
    projectId: digest.projectId,
    limit: 17,
    expires: null,
  });
});

it("ends stale previews and offers without mistaking a matching Git tip for live source", async () => {
  const hugo = await invite("hugo");
  const { params, ask, visitor, projectId } = hugo;
  await hugo.deploy("one");
  const old = await recordOf(hugo);
  const build = await hugo.deploy("two");
  const { address } = await ask((cloud) => cloud.project.preview({ params, payload: { build } }));
  const recipient = await invite("inka");
  await ask((cloud) =>
    cloud.transfer.start({ params, payload: { organization: "Organization of inka" } }),
  );
  await goBackTo(hugo, old);
  await visitor.run(async () => {
    // The builds that came later aren't in the backup.
    const builds = await site.system.data.builds.all({ where: { projectId, hash: build } });
    for (const { id } of builds) await site.system.data.builds.delete(id, { forever: true });
  });
  await restoreEverything(hugo);
  await local.advance("6 minutes");
  expect((await fetch(address)).ok).toBe(false);
  expect(await visitor.run(() => openSite({ name: params.project }))).toMatchObject({
    offer: null,
    trouble: expect.any(String),
  });

  const commit = "d".repeat(40);
  const tree = { treeHash: "e".repeat(40), parents: [], committedAt: 1 };
  intercept(({ url }) => {
    const { pathname } = new URL(url);
    const result = pathname.endsWith(`/repos/${projectId}/refs`)
      ? { refs: [{ name: "refs/heads/main", hash: commit }] }
      : pathname.endsWith(`/commit/${commit}`)
        ? { ...tree, message: commitMessageOf(build) }
        : null;
    return result ? Response.json({ success: true, errors: [], result }) : undefined;
  });
  await hugo.keepLive();
  await expect(
    ask((cloud) => cloud.source.find({ params, payload: { release: null } })),
  ).rejects.toThrow("wasn't saved");
  const { live } = await hugo.status();
  expect(live).toMatchObject({ hasSource: false, commit: null });
  await ask((cloud) =>
    cloud.transfer.start({ params, payload: { organization: "Organization of inka" } }),
  );
  expect(await recipient.visitor.run(() => openOffer({ name: params.project }))).toMatchObject({
    live: { release: live?.release, commit: null },
  });
});

it("retries the ownership comparison after a restore loses contact with the host", async () => {
  const { visitor: admin } = await openInstallation();
  const shop = await invite("fabric");
  await shop.deploy("one");
  await local.advance("2 minutes");
  const original = await shop.assignment({ ownership: 0 });
  expect.assert(original);
  await admin.run(async () => {
    await site.system.data.projectOwnerships.update(original.id, { since: site.now() });
    await site.system.data.lastTime.update("only", { time: original.since });
  });

  const unavailable = new Error("Ownership check unavailable");
  using service = vi.spyOn(env.ENGINE, "updateUsageOwner");
  service.mockRejectedValueOnce(unavailable);
  await expect(admin.run(lookForRestore)).rejects.toThrow(unavailable);
  await local.advance("6 minutes");
  expect(
    await admin.run(() => env.ENGINE.updateUsageOwner(original, { kind: "register" })),
  ).toBeNull();
});

it("suspends remote search when a restored project has no ownership record", async () => {
  const { visitor: admin } = await openInstallation();
  const shop = await invite("linen");
  await shop.deploy("one");
  const original = await shop.assignment({ ownership: 0 });
  expect.assert(original);
  await admin.run(() => site.system.data.projectOwnerships.delete(original.id, { forever: true }));
  await admin.run(markDifferences);
  expect(
    await admin.run(() => env.ENGINE.updateUsageOwner(original, { kind: "register" })),
  ).toBeNull();
  expect(await shop.assignment({ ownership: 0 })).toBeNull();
  expect(await shop.page()).toBe("one");
});

it("keeps deployment available when the host cannot record search ownership", async () => {
  const shop = await invite("denim");
  using service = vi.spyOn(env.ENGINE, "updateUsageOwner");
  service.mockRejectedValue(new Error("Usage service unavailable"));
  await shop.deploy("one");
  expect(await shop.page()).toBe("one");
});
