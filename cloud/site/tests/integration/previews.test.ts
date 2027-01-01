import { NoProject, NotNow, Refused } from "@repo/cloud-contract";
import { expect, it, vi } from "vitest";

import { addKey, endKey, listKeys } from "../../src/command/keys";
import { findDifferences } from "../../src/installation/reconcile";
import { tryRuntime } from "../../src/installation/upgrades";
import { openOrganization, takeOut } from "../../src/pages/people";
import {
  openPreviewLink,
  openSite,
  planPreview,
  publishPreview,
  readPreviewEmails,
  stopPreview,
  undoDeletion,
} from "../../src/pages/site";
import { endPreview } from "../../src/projects/previews";
import { deploy } from "../../src/projects/wanted";
import { site } from "../../src/site";
import {
  before,
  commandOf,
  give,
  grant,
  intercept,
  invite,
  readSecrets,
  showBuild,
  join,
  local,
  openInstallation,
  openRuntime,
  outside,
  publish,
  startTrial,
} from "../cloud";

const read = async (address: string) => {
  const answer = await fetch(address);
  return answer.ok ? (await answer.json()).page : null;
};

it("keeps two reviews open before launch and publishes exactly the selected one", async () => {
  const tea = await invite("first-tea");
  const {
    visitor,
    params: { project: name },
  } = tea;
  const first = await showBuild(tea, "one");
  const selection = { name, id: first.id };
  const second = await showBuild(tea, "two");
  expect(second.address).not.toBe(first.address);
  expect(second.studio).not.toBe(first.studio);
  expect([await read(first.address), await read(second.address), await tea.page()]).toEqual([
    "one",
    "two",
    null,
  ]);
  const { previews } = await visitor.run(() => openSite({ name }));
  expect(previews).toMatchObject([
    { id: second.id, isLive: false },
    { id: first.id, isLive: false },
  ]);
  const differences = await visitor.run(findDifferences);
  expect(differences.filter((one) => "name" in one && one.name === name)).toEqual([]);
  expect(await visitor.run(() => planPreview(selection))).toMatchObject({
    isKnown: true,
    values: [],
  });
  expect(await visitor.run(() => publishPreview({ ...selection, replaces: null }))).toMatchObject({
    ok: true,
  });
  await local.advance("0 minutes");
  expect(await tea.page()).toBe("one");
  expect(await visitor.run(() => openSite({ name }))).toMatchObject({
    live: { build: first.build, release: 1 },
    previews: [
      { id: second.id, isLive: false, newerThanPreview: { release: 1 } },
      { id: first.id, isLive: true },
    ],
  });
  expect(await visitor.run(() => stopPreview(selection))).toMatchObject({ ok: true });
  expect([await read(first.address), await read(second.address), await tea.page()]).toEqual([
    null,
    "two",
    "one",
  ]);
});

it("gives a signed-in member the selected Studio and inbox only while the review is open", async () => {
  const tea = await invite("reviewer-tea");
  const { visitor } = await join(tea, "reviewer@example.com", "member", [
    "previews.review",
    "previews.inbox",
    "previews.end",
  ]);
  const other = await invite("another-shop");
  const { id, studio } = await showBuild(tea, "shop");
  const selection = { name: tea.params.project, id };
  const link = await visitor.run(() => openPreviewLink(selection));
  if (!link.ok) throw new Error(link.message);
  expect(new URL(link.value.url).origin).toBe(studio);
  expect(await visitor.run(() => readPreviewEmails({ ...selection, skip: 0 }))).toMatchObject({
    ok: true,
    value: { emails: [] },
  });
  expect(await other.visitor.run(() => openPreviewLink(selection))).toMatchObject({ ok: false });
  const wrong = { name: other.params.project, id };
  expect(await other.visitor.run(() => readPreviewEmails({ ...wrong, skip: 0 }))).toMatchObject({
    ok: false,
  });
  expect(await other.visitor.run(() => publishPreview({ ...wrong, replaces: null }))).toMatchObject(
    { ok: false },
  );
  await expect(
    other.ask((cloud) => cloud.project.endPreview({ params: { ...other.params, preview: id } })),
  ).rejects.toThrow(NoProject);
  expect(await visitor.run(() => stopPreview(selection))).toMatchObject({ ok: true });
  expect(await visitor.run(() => openPreviewLink(selection))).toMatchObject({ ok: false });
  expect(await visitor.run(() => readPreviewEmails({ ...selection, skip: 0 }))).toMatchObject({
    ok: false,
  });
  expect(await visitor.run(() => publishPreview({ ...selection, replaces: null }))).toMatchObject({
    ok: false,
  });
  expect((await tea.status()).live).toBeNull();
});

it("keeps the live site secret out of a review even when both builds use the same setting", async () => {
  const shop = await invite("real-weather");
  const { params, ask } = shop;
  await ask((cloud) =>
    cloud.secrets.set({
      params: { ...params, name: "WEATHER_KEY" },
      payload: { reader: "site", value: "live-weather" },
    }),
  );
  await shop.deploy("shop");
  const { address } = await showBuild(shop, "shop");
  expect(await readSecrets(address)).not.toHaveProperty("WEATHER_KEY");
  expect(await readSecrets((await shop.status()).address)).toMatchObject({
    WEATHER_KEY: "live-weather",
  });
});

it("keeps a colleague's release live until the reviewer approves replacing it", async () => {
  const tea = await invite("stale-question");
  const { visitor, params } = tea;
  const { id } = await showBuild(tea, "two");
  const publish = (replaces: number | null) =>
    visitor.run(() => publishPreview({ name: params.project, id, replaces }));
  await tea.deploy("one");
  expect(await publish(null)).toMatchObject({ ok: false });
  expect(await tea.page()).toBe("one");

  const build = await tea.upload("one");
  await tea.ask((cloud) =>
    cloud.project.deploy({ params, payload: tea.saved(build, "a".repeat(40)) }),
  );
  await local.advance("0 minutes");
  expect(await publish(1)).toMatchObject({ ok: false });
  expect((await tea.status()).live).toMatchObject({ release: 2, build });
  expect(await publish(2)).toMatchObject({ ok: true });
  expect(await tea.page()).toBe("two");
});

it("does not interrupt a deployment that started while a publish question was open", async () => {
  const tea = await invite("still-deploying");
  const { id } = await showBuild(tea, "two");
  const project = await tea.opened();
  let failure: unknown;
  before("/deploy/prepare", async () => {
    try {
      await deploy(project, { preview: id, replaces: null });
    } catch (error) {
      failure = error;
    }
  });
  await tea.deploy("one");
  expect(failure).toBeInstanceOf(Refused);
  expect(await tea.page()).toBe("one");
});

it("accepts only one of two simultaneous approvals for the first launch", async () => {
  const tea = await invite("joint-launch");
  const colleague = await join(tea, "other-reviewer@example.com", "member", ["releases.publish"]);
  const first = await showBuild(tea, "one");
  const second = await showBuild(tea, "two");
  const name = tea.params.project;
  const [a, b] = await Promise.all([
    tea.visitor.run(() => publishPreview({ name, id: first.id, replaces: null })),
    colleague.visitor.run(() => publishPreview({ name, id: second.id, replaces: null })),
  ]);
  expect(a.ok).not.toBe(b.ok);
  expect(await tea.page()).toBe(a.ok ? "one" : "two");
});

it("allows a corrected preview after refusing one with missing production settings", async () => {
  const tea = await invite("simulated-shop");
  const { id, address, build } = await showBuild(tea, "shop");
  const selection = { name: tea.params.project, id };
  await tea.visitor.run(() => publishPreview({ ...selection, replaces: null }));
  await local.advance("0 minutes");
  expect(await tea.status()).toMatchObject({
    live: null,
    refused: { build, reason: expect.stringContaining("WEATHER_KEY") },
  });
  expect(await read(address)).toBe("shop");
  const fixed = await showBuild(tea, "one");
  await tea.visitor.run(() =>
    publishPreview({ name: tea.params.project, id: fixed.id, replaces: null }),
  );
  expect(await tea.page()).toBe("one");
});

it("expires a review after its week, without ending a newer one", async () => {
  const wim = await invite("wim");
  const { visitor } = wim;
  const started = await visitor.run(async () => site.now());
  const first = await showBuild(wim, "one");
  expect(Math.round((first.until.getTime() - started.getTime()) / 86_400_000)).toBe(7);
  // Move just this deadline. Advancing a week would also run every other site's scheduled jobs.
  await visitor.run(() =>
    site.system.data.previews.update(first.id, { until: new Date(site.now().getTime() + 60_000) }),
  );
  const second = await showBuild(wim, "two");
  await local.advance("6 minutes");
  expect(await read(first.address)).toBeNull();
  expect((await wim.status()).previews).toMatchObject([{ id: second.id }]);
  expect(await read(second.address)).toBe("two");
});

it.each([
  { reason: "suspended", stage: "live" },
  { reason: "deleted", stage: "live" },
  { reason: "suspended", stage: "new" },
  { reason: "deleted", stage: "new" },
])(
  "keeps reviews closed when a $stage project is $reason and restored",
  async ({ reason, stage }) => {
    const live = stage === "live";
    const shop = await invite(`${reason}-${stage}`);
    const { visitor, params } = shop;
    if (live) await shop.deploy("one");
    const first = await showBuild(shop, "one");
    const second = await showBuild(shop, "two");
    let pageDuringCleanup: string | null | undefined;
    before("preview-claims/", async () => {
      pageDuringCleanup = await shop.page();
    });
    if (reason === "suspended") await shop.takeOffline();
    else await shop.ask((cloud) => cloud.deletion.start({ params }));
    await local.advance("0 minutes");
    expect(pageDuringCleanup).toBeNull();
    expect(await shop.page()).toBeNull();
    expect([await read(first.address), await read(second.address)]).toEqual([null, null]);

    if (reason === "suspended") await shop.bringBack();
    else await visitor.run(() => undoDeletion({ name: params.project }));
    expect(await shop.page()).toBe(live ? "one" : null);
    expect(await shop.status()).toMatchObject({
      takenOffline: null,
      dataGoesAt: null,
      previews: [],
    });
    const fresh = await showBuild(shop, "two");
    expect([
      await read(first.address),
      await read(second.address),
      await read(fresh.address),
    ]).toEqual([null, null, "two"]);
  },
);

it("accepts the same end request after a lost reply without touching another review", async () => {
  const tea = await invite("lost-stop");
  const first = await showBuild(tea, "one");
  const second = await showBuild(tea, "two");
  const params = { ...tea.params, preview: first.id };
  const end = () => tea.ask((cloud) => cloud.project.endPreview({ params }));
  await end();
  await end();
  expect([await read(first.address), await read(second.address)]).toEqual([null, "two"]);
  expect((await tea.status()).previews).toMatchObject([{ id: second.id }]);
});

it("withdraws review access during a production deployment and reports pending cleanup", async () => {
  const tea = await invite("busy-tea");
  const { visitor, params, ask } = tea;
  const browser = await showBuild(tea, "one");
  const cli = await showBuild(tea, "one");
  const active = await showBuild(tea, "two");
  const project = await tea.opened();
  let pending = false;
  let cliFailure: unknown;
  before("/deploy/prepare", async () => {
    // visitor.run waits for all workflows, including the deployment paused here.
    pending = (await endPreview(project, browser.id)).pending;
    try {
      await ask((cloud) => cloud.project.endPreview({ params: { ...params, preview: cli.id } }));
    } catch (error) {
      cliFailure = error;
    }
  });
  await tea.deploy("one");
  expect(pending).toBe(true);
  expect(cliFailure).toBeInstanceOf(NotNow);
  const selection = { name: params.project, id: browser.id };
  expect(await visitor.run(() => publishPreview({ ...selection, replaces: 1 }))).toMatchObject({
    ok: false,
  });
  expect([await read(browser.address), await read(cli.address)]).toEqual([null, null]);
  expect((await tea.status()).previews).toMatchObject([{ id: active.id }]);
  await local.advance("6 minutes");
  expect([await tea.page(), await read(active.address)]).toEqual(["one", "two"]);
});

it("retries a handoff during provisioning without ending the new organization's review", async () => {
  const tea = await invite("handoff");
  const next = await invite("new-owners");
  const { params, ask } = tea;
  await join(next, "handoff@example.com", "owner");
  await tea.deploy("one");
  const first = await showBuild(tea, "two");
  const build = await tea.upload("one");
  before("/deploy/activate", async () => {
    await ask((cloud) =>
      cloud.transfer.start({ params, payload: { organization: "Organization of new-owners" } }),
    );
  });
  await expect(
    ask((cloud) => cloud.project.preview({ params, payload: { build } })),
  ).rejects.toThrow(Refused);
  await give(next.visitor, params.project, [
    "previews.create",
    "previews.read",
    "previews.review",
    "releases.publish",
  ]);
  const old = { name: params.project, id: first.id };
  expect(await next.visitor.run(() => publishPreview({ ...old, replaces: 1 }))).toMatchObject({
    ok: false,
  });
  expect(await next.visitor.run(() => openPreviewLink(old))).toMatchObject({ ok: false });
  expect(await next.ask((cloud) => cloud.project.previews({ params }))).toEqual([]);
  const review = await next.ask((cloud) =>
    cloud.project.preview({ params, payload: { build: first.build } }),
  );
  await local.advance("6 minutes");
  expect([await read(first.address), await read(review.address), await tea.page()]).toEqual([
    null,
    "two",
    "one",
  ]);
});

it("retires a pending upload when the key that started it ends", async () => {
  const shop = await invite("withdrawing");
  const { visitor, params, projectId } = shop;
  const project = await shop.opened();
  const token = await visitor.run(() => addKey(project, "CI"));
  const [key] = await visitor.run(() => listKeys(projectId));
  if (!key) throw new Error("Missing CI key");
  const ask = commandOf(await local.visitor(), token);
  const build = await shop.upload("one");
  before("namespaces/previews/scripts", () => visitor.run(() => endKey(project, key.id)));
  await expect(
    ask((cloud) => cloud.project.preview({ params, payload: { build } })),
  ).rejects.toThrow(Refused);
  await local.advance("6 minutes");
  expect((await shop.status()).previews).toEqual([]);
  expect(
    (await visitor.run(findDifferences)).filter(
      (one) => "name" in one && one.name === params.project,
    ),
  ).toEqual([]);
});

it("reports a page that failed to load without losing its review", async () => {
  const zak = await invite("zak");
  const { address, problem } = await showBuild(zak, "broken");
  expect(problem).toBeTruthy();
  expect((await zak.status()).previews).toMatchObject([{ address }]);
});

it("retires every affected review when organization removal stalls at the host", async () => {
  const school = await invite("school-organization");
  const { visitor, organizationId: organization } = school;
  const email = "tutor@example.com";
  const tutor = await join(school, email, "member");
  const college = await invite("separate-tea");
  await join(college, email, "member");
  for (const owner of [school, college]) await grant(owner, tutor.id, "previews.read");
  const reviews = (params: typeof school.params) =>
    tutor.ask((cloud) => cloud.project.previews({ params }));
  const { members } = await visitor.run(() => openOrganization({ id: organization }));
  const member = members.find(({ accountId }) => accountId === tutor.id);
  if (!member) throw new Error("Missing organization member");
  const first = await showBuild(school, "one");
  const second = await showBuild(school, "two");
  const other = await showBuild(college, "one");
  expect(await reviews(school.params)).toHaveLength(2);

  let duringRemoval: (string | null)[] = [];
  before("preview-claims/", async () => {
    await local.advance("6 minutes");
    duringRemoval = [
      await read(first.address),
      await read(second.address),
      await read(other.address),
    ];
  });
  expect(await visitor.run(() => takeOut({ organization, id: member.id }))).toMatchObject({
    ok: true,
  });
  expect(duringRemoval).toEqual([null, null, "one"]);
  await expect(reviews(school.params)).rejects.toThrow(NoProject);
  expect(await reviews(college.params)).toMatchObject([{ id: other.id }]);
});

it("ends the previews from before a removal whose request was lost, and keeps later ones", async () => {
  const clinic = await invite("clinic");
  const other = await invite("separate-clinic");
  const { visitor, organizationId: organization } = clinic;
  const nurse = await join(clinic, "nurse@example.com", "member");
  const { members } = await visitor.run(() => openOrganization({ id: organization }));
  const id = members.find(({ accountId }) => accountId === nurse.id)?.id ?? "";
  const earlier = await showBuild(clinic, "one");
  const elsewhere = await showBuild(other, "one");

  const save = site.system.batch.bind(site.system);
  const saved = vi.fn<() => void>();
  using service = vi.spyOn(site.system, "batch");
  service.mockImplementationOnce(async (...change) => {
    await save(...change);
    saved();
    return new Promise(() => {});
  });
  await Promise.race([
    visitor.run(() => takeOut({ organization, id })),
    vi.waitFor(() => expect(saved).toHaveBeenCalled()),
  ]);
  expect(await read(earlier.address)).toBe("one");

  const later = await showBuild(clinic, "two");
  await local.advance("2 minutes");
  expect(await read(earlier.address)).toBeNull();
  expect(await read(later.address)).toBe("two");
  expect(await read(elsewhere.address)).toBe("one");
});

it("ends a removed member's earlier previews once the host responds, and keeps later ones", async () => {
  const bakery = await invite("bakery");
  const { visitor, organizationId: organization } = bakery;
  const baker = await join(bakery, "baker@example.com", "member");
  const { members } = await visitor.run(() => openOrganization({ id: organization }));
  const id = members.find(({ accountId }) => accountId === baker.id)?.id ?? "";
  const earlier = await showBuild(bakery, "one");

  const recover = intercept(({ url }) =>
    decodeURIComponent(url).includes("preview-claims/")
      ? new Response("Unavailable", { status: 503 })
      : undefined,
  );
  expect(await visitor.run(() => takeOut({ organization, id }))).toMatchObject({ ok: true });
  expect(await read(earlier.address)).toBe("one");
  recover();

  const later = await showBuild(bakery, "two");
  await local.advance("6 minutes");
  expect(await read(earlier.address)).toBeNull();
  expect(await read(later.address)).toBe("two");
});

it("leaves a review running on its original Runtime through a production upgrade and rewind", async () => {
  const { visitor: ada, by } = await openInstallation();
  const uma = await invite("uma");
  const { params, ask } = uma;
  await uma.deploy("one");
  const { address, runtime } = await showBuild(uma, "two");
  const version = "7.0.0-next";
  await publish(uma, version);
  await local.advance("2 minutes");
  const { id } = await openRuntime(uma, version);
  const actor = await by();
  await ada.run(() => tryRuntime(actor, id, "uma-site"));
  expect(await uma.visitor.run(() => openSite({ name: params.project }))).toMatchObject({
    runtime: version,
  });
  const to = new Date("2026-12-01T09:00Z");
  await outside({ history: to });
  await ask((cloud) => cloud.data.rewind({ params, payload: { id: crypto.randomUUID(), to } }));
  await local.advance("6 minutes");
  expect(await uma.status()).toMatchObject({
    live: { release: 1 },
    rewind: { undo: expect.any(Date), problem: null },
    previews: [{ address, runtime }],
  });
  expect([await uma.page(), await read(address)]).toEqual(["one", "two"]);
});

it("requires a fresh review when production would use a different Runtime", async () => {
  const tea = await invite("new-runtime");
  const { params } = tea;
  await tea.deploy("one");
  const original = await showBuild(tea, "one");
  const review = await showBuild(tea, "two");
  const version = "7.0.0-other";
  await startTrial(tea, version);
  const current = await tea.visitor.run(() => openSite({ name: params.project }));
  expect(current.runtime).toBe(version);
  const result = await tea.visitor.run(() =>
    publishPreview({
      name: params.project,
      id: review.id,
      replaces: current.live?.release ?? null,
    }),
  );
  expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/preview/iu) });
  expect(current.previews.find(({ id }) => id === original.id)?.isLive).toBe(false);
  expect(await tea.page()).toBe("one");
  expect(await read(review.address)).toBe("two");
});

it("keeps the reviewed Runtime requirement while waiting for a production secret", async () => {
  const tea = await invite("waiting-runtime");
  const { params } = tea;
  await tea.deploy("one");
  const review = await showBuild(tea, "shop");
  await tea.visitor.run(() => publishPreview({ name: params.project, id: review.id, replaces: 1 }));
  expect((await tea.status()).refused?.reason).toContain("WEATHER_KEY");
  await startTrial(tea, "7.0.0-trial");
  await tea.ask((cloud) =>
    cloud.secrets.set({
      params: { ...params, name: "WEATHER_KEY" },
      payload: { reader: "site", value: "production" },
    }),
  );
  await local.advance("0 minutes");
  expect(await tea.page()).toBe("one");
  expect((await tea.status()).refused?.reason).toMatch(/preview/iu);
});
