import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { chooseLanguage } from "../../src/pages/frame";
import { chooseAdministrator } from "../../src/pages/people";
import {
  readProjectLimits,
  openProjectCapacity,
  reviewProjectLimits,
  applyProjectLimits,
} from "../../src/pages/project-limits";
import { takeSite } from "../../src/pages/site";
import { createSite } from "../../src/pages/sites";
import { site } from "../../src/site";
import {
  grant,
  invite,
  type Invited,
  local,
  loseStart,
  named,
  openInstallation,
  reviewOffer,
  showBuild,
} from "../cloud";
import { draw } from "../draw";
import { recovery } from "../succession";

const { visitor: admin } = await openInstallation();

type Edit = Partial<Parameters<typeof reviewProjectLimits>[0]>;
async function change(input: Edit) {
  const { revision } = await admin.run(() => readProjectLimits());
  const review = await admin.run(() =>
    reviewProjectLimits({ kind: "defaults", revision, reason: "Trial", ...input }),
  );
  expect.assert(review.ok);
  expect(await admin.run(() => applyProjectLimits({ token: review.value.token }))).toMatchObject({
    ok: true,
    value: { kind: "applied" },
  });
}

const create = (shop: Invited, name: string) =>
  shop.visitor.run(() => createSite({ name, organization: shop.organizationId, visitors: "asia" }));

it("gives only one organization the last installation slot", async () => {
  const a = await invite("boards");
  const b = await invite("cards");
  const sites = (await read()).installation.used + 1;
  await change({ sites });
  const results = await Promise.all([create(a, "boards-two"), create(b, "cards-two")]);
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect((await read()).installation.used).toBe(sites);
  await change({ kind: "private" });
});

it("does not charge a start to the site that loses the last preview slot", async () => {
  const a = await invite("bottles");
  const b = await invite("baskets");
  const previews = (await read()).previews.used + 1;
  await change({ previews, previewHour: 1 });
  const result = await Promise.allSettled([showBuild(a, "one"), showBuild(b, "one")]);
  expect(result.filter((answer) => answer.status === "fulfilled")).toHaveLength(1);
  const winner = result[0].status === "fulfilled" ? a : b;
  const loser = winner === a ? b : a;
  const [first] = (await winner.status()).previews;
  expect.assert(first);
  await winner.ask((cloud) =>
    cloud.project.endPreview({ params: { ...winner.params, preview: first.id } }),
  );
  await expect(showBuild(winner, "two")).rejects.toThrow("hour");
  expect((await usage(winner)).previewsLeft).toBe(0);
  expect((await usage(loser)).previewsLeft).toBe(1);
  expect((await showBuild(loser, "two")).address).toBeTruthy();
  await change({ kind: "private" });
});

const usage = (shop: Invited, name = shop.params.project) =>
  shop.visitor.run(() => openProjectCapacity({ name }));
const read = () => admin.run(() => readProjectLimits());

it("keeps the private limits until explicitly changed and admits a single new deploy under the trial", async () => {
  const shop = await invite("linen");
  expect(await usage(shop)).toMatchObject({
    sitePreviews: { limit: 10 },
    previewHour: { limit: 6 },
    deployMinute: { limit: 3 },
    deployHour: { limit: 30 },
  });
  await change({ kind: "trial" });
  const build = await shop.upload("one");
  const attempts = await Promise.allSettled([shop.want(build), shop.want(build)]);
  expect(attempts.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  await local.advance("0 minutes");
  expect(await shop.page()).toBe("one");
  expect(await usage(shop)).toMatchObject({
    organization: 3,
    sitePreviews: { limit: 2 },
    previewHour: { limit: 3 },
    deployMinute: { used: 1, remaining: 0 },
    deployHour: { used: 1, remaining: 5 },
  });
  await local.advance("1 minute");
  await shop.deploy("two");
  await expect(shop.want(build)).rejects.toThrow("minute");
  await shop.ask((cloud) =>
    cloud.project.rollBack({ params: shop.params, payload: { release: 1 } }),
  );
  await local.advance("0 minutes");
  expect(await shop.page()).toBe("one");
  expect(await usage(shop)).toMatchObject({ deployHour: { used: 2 } });
  await change({ kind: "private" });
});

it("lets a lost workflow start recover with no attempts remaining", async () => {
  const shop = await invite("ribbon");
  await change({ kind: "exception", projectId: shop.projectId, deployHour: 1 });
  loseStart();
  const build = await shop.deploy("one");
  expect((await shop.status()).working).toContain("confirm");
  await expect(shop.want(build)).rejects.toThrow("hour");
  await local.advance("7 minutes");
  expect(await shop.page()).toBe("one");
  expect(await usage(shop)).toMatchObject({ deployHour: { used: 1, limit: 1 } });
});

it("keeps a failed preview claim until cleanup and charges the attempt just once", async () => {
  const shop = await invite("chalk");
  await change({ kind: "exception", projectId: shop.projectId, sitePreviews: 1, previewHour: 2 });
  {
    using start = vi.spyOn(env.ENGINE, "putPreview");
    start.mockImplementationOnce(async (_, __, record) => {
      await record.claim("a".repeat(32));
      return { status: "refused", reason: "Couldn't provision this build." };
    });
    using end = vi.spyOn(env.ENGINE, "endPreview");
    end.mockResolvedValue({ status: "later", reason: "Still cleaning up." });
    await expect(showBuild(shop, "one")).rejects.toThrow("provision");
    await expect(showBuild(shop, "one")).rejects.toThrow("preview limit");
    expect(await usage(shop)).toMatchObject({
      sitePreviews: { used: 1 },
      previewHour: { used: 1 },
    });
  }
  await local.advance("5 minutes");
  expect(await usage(shop)).toMatchObject({ sitePreviews: { used: 0 }, previewHour: { used: 1 } });
  await showBuild(shop, "one");
  expect(await usage(shop)).toMatchObject({ sitePreviews: { used: 1 }, previewHour: { used: 2 } });
});

it("checks the receiving organization on acceptance, preserves site spend and releases the former slot", async () => {
  const from = await invite("kites");
  const to = await invite("yarn");
  await from.deploy("one");
  await from.ask((cloud) =>
    cloud.transfer.start({
      params: from.params,
      payload: { organization: "Organization of yarn" },
    }),
  );
  const offer = await reviewOffer(to, from);
  const accept = () => to.visitor.run(() => takeSite(offer));
  await change({ organization: 1 });
  expect(await accept()).toMatchObject({
    ok: false,
    message: expect.stringContaining("site limit"),
  });
  expect(await create(from, "more-kites")).toMatchObject({ ok: false });
  await change({ organization: 2, deployHour: 1 });
  expect(await accept()).toMatchObject({ ok: true });
  expect(await create(to, "more-yarn")).toMatchObject({ ok: false });
  expect(await create(from, "more-kites")).toMatchObject({ ok: true });
  const name = from.params.project;
  await grant(to, to.accountId, "site.read", name);
  const inherited = await usage(to, name);
  expect(inherited).toMatchObject({
    deployHour: { remaining: 0, used: null },
    organizationFull: true,
  });
  expect(JSON.stringify(inherited)).not.toContain(from.organizationId);
  await expect(usage(from)).rejects.toMatchObject({ isNotFound: true });
  await change({ kind: "private" });
});

it("reviews current impact again on undo and never lets a member see or replay the operator's choice", async () => {
  const shop = await invite("marbles");
  const { revision } = await read();
  const edit = {
    kind: "exception",
    revision,
    reason: "One trial release",
    projectId: shop.projectId,
    deployHour: 1,
  } as const;
  const review = () => admin.run(() => reviewProjectLimits(edit));
  const apply = (token: string) => admin.run(() => applyProjectLimits({ token }));
  await expect(shop.visitor.run(() => readProjectLimits())).rejects.toMatchObject({
    isNotFound: true,
  });
  expect(await shop.visitor.run(() => reviewProjectLimits(edit))).toMatchObject({ ok: false });
  const old = await review();
  expect.assert(old.ok);
  expect(
    await shop.visitor.run(() => applyProjectLimits({ token: old.value.token })),
  ).toMatchObject({ ok: false });
  await shop.deploy("one");
  expect(await apply(old.value.token)).toMatchObject({ ok: true, value: { kind: "stale" } });
  const fresh = await review();
  expect.assert(fresh.ok);
  expect(fresh.value.sites.find((one) => one.id === shop.projectId)?.deployHour.remaining).toBe(0);
  for (let i = 0; i < 2; i++)
    expect(await apply(fresh.value.token)).toMatchObject({
      ok: true,
      value: { revision: revision + 1 },
    });
  const current = await read();
  expect(current.history[0]).toMatchObject({
    by: named,
    reason: edit.reason,
    after: { deployHour: 1 },
  });
  const undo = await admin.run(() =>
    reviewProjectLimits({ kind: "undo", reason: "Reopen", revision: revision + 1 }),
  );
  expect.assert(undo.ok);
  expect(undo.value.sites.find((one) => one.id === shop.projectId)?.deployHour.remaining).toBe(29);
  expect(await apply(undo.value.token)).toMatchObject({
    ok: true,
    value: { revision: revision + 2 },
  });
  expect(await usage(shop)).toMatchObject({ deployHour: { used: 1, limit: 30 } });
});

it("drops a temporary exception exactly at UTC midnight and invalidates the outstanding review", async () => {
  const shop = await invite("garden");
  const expires = await admin.run(async () => site.today({ days: 1 }));
  await change({ kind: "exception", projectId: shop.projectId, previewHour: 0, expires });
  await expect(showBuild(shop, "one")).rejects.toThrow("paused");
  const at = await admin.run(async () => site.at(expires, "00:00"));
  using clock = vi.spyOn(site, "now");
  clock.mockReturnValue(new Date(at.getTime() - 1));
  const { revision } = await read();
  const review = await admin.run(() =>
    reviewProjectLimits({ kind: "trial", revision, reason: "Tighten" }),
  );
  expect.assert(review.ok);
  clock.mockReturnValue(at);
  expect(await admin.run(() => applyProjectLimits({ token: review.value.token }))).toMatchObject({
    ok: true,
    value: { kind: "stale" },
  });
  expect(await usage(shop)).toMatchObject({ previewHour: { limit: 6 }, expires: null });
});

it("keeps a recoverable site in the organization count and never charges a failed creation", async () => {
  const shop = await invite("salt");
  await change({ organization: 2 });
  expect(await create(shop, shop.params.project)).toMatchObject({ ok: false });
  await shop.ask((cloud) => cloud.deletion.start({ params: shop.params }));
  await local.advance("0 minutes");
  const both = await Promise.all([create(shop, "fine-salt"), create(shop, "coarse-salt")]);
  expect(both.filter((result) => result.ok)).toHaveLength(1);
  expect(await create(shop, "sea-salt")).toMatchObject({ ok: false });
  await change({ kind: "private" });
});

it("does not revive an outstanding review when the same administrator returns", async () => {
  const peer = await local.visitor({ email: "peer@team.example" });
  const id = peer.accountId;
  expect.assert(id);
  const appoint = async (isOne: boolean) =>
    expect(await admin.run(() => chooseAdministrator({ id, isOne }))).toMatchObject({ ok: true });
  await appoint(true);
  const { revision } = await read();
  const review = await peer.run(() =>
    reviewProjectLimits({ kind: "trial", revision, reason: "Sale" }),
  );
  expect.assert(review.ok);
  await appoint(false);
  const apply = () => peer.run(() => applyProjectLimits({ token: review.value.token }));
  expect(await apply()).toMatchObject({ ok: false });
  await appoint(true);
  expect(await apply()).toMatchObject({ ok: true, value: { kind: "stale" } });
  expect((await read()).revision).toBe(revision);
});

it("shows the member a localized pause and remedy without the operator's reason or other sites", async () => {
  const shop = await invite("wool", ["site.read"]);
  await change({
    kind: "exception",
    projectId: shop.projectId,
    previewHour: 0,
    reason: "Private operator note",
  });
  await shop.visitor.run(() => chooseLanguage({ language: "fr" }));
  const page = await draw(shop.visitor, "/sites/wool-site/usage");
  expect(page.text).toContain("Suspension par l’administrateur");
  expect(page.text).toContain("Demandez à l’administrateur");
  expect(page.text).not.toContain("Private operator note");
  expect(page.text).not.toContain("Modifier les limites");
  expect(page.text).not.toContain("salt-site");
  expect((await draw(admin, "/installation/usage")).text).toContain("Change limits");
});

it("keeps an existing preview usable after a pause and admits the next start without a redeploy", async () => {
  const shop = await invite("craft");
  const first = await showBuild(shop, "one");
  await change({ kind: "exception", projectId: shop.projectId, sitePreviews: 0 });
  await expect(showBuild(shop, "two")).rejects.toThrow("preview limit");
  expect((await shop.status()).previews).toMatchObject([{ id: first.id, until: first.until }]);
  expect((await fetch(first.address)).status).toBe(200);
  await change({ kind: "inherit", projectId: shop.projectId });
  expect((await showBuild(shop, "two")).id).not.toBe(first.id);
  expect(await usage(shop)).toMatchObject({ sitePreviews: { used: 2 }, previewHour: { used: 2 } });
});

it("lets a quiet site deploy while another exhausts its private or trial budget", async () => {
  const busy = await invite("press");
  const quiet = await invite("maps");
  const [first, second] = await Promise.all([busy.upload("one"), quiet.upload("two")]);
  for (const kind of ["private", "trial"] as const) {
    await change({ kind });
    const attempts = await Promise.allSettled(Array.from({ length: 5 }, () => busy.want(first)));
    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(
      kind === "private" ? 3 : 1,
    );
    await quiet.want(second);
    await local.advance("1 minute");
    expect(await quiet.page()).toBe("two");
    expect(await busy.page()).toBe("one");
  }
  expect((await usage(busy)).deployHour).toMatchObject({ used: 4, remaining: 2 });
  expect((await usage(quiet)).deployHour).toMatchObject({ used: 2, remaining: 4 });
  await change({ kind: "private" });
});

it("holds the receiving organization's last slot while Studio ends an active recovery", async () => {
  const { project, start, view } = await recovery("composer");
  const recipient = await invite("orchestra");
  const { claim } = await start();
  await project.ask((cloud) =>
    cloud.transfer.start({
      params: project.params,
      payload: { organization: "Organization of orchestra" },
    }),
  );
  const offer = await reviewOffer(recipient, project);
  const accept = () => recipient.visitor.run(() => takeSite(offer));
  await change({ organization: 1 });
  expect(await accept()).toMatchObject({ ok: false });
  expect((await view()).claim?.id).toBe(claim.id);
  await change({ organization: 2 });
  const advance = env.ENGINE.advanceOwnership;
  using studio = vi.spyOn(env.ENGINE, "advanceOwnership");
  let creation: Awaited<ReturnType<typeof create>> | undefined;
  studio.mockImplementationOnce(async (...args) => {
    const outcome = await advance(...args);
    creation = await create(recipient, "competing-site");
    return outcome;
  });
  expect(await accept()).toMatchObject({ ok: true });
  expect(creation).toMatchObject({ ok: false });
  expect(await project.assignment({ ownership: 1 })).toMatchObject({
    organizationId: recipient.organizationId,
  });
  await change({ kind: "private" });
});

it("releases a destination slot on withdrawal and rejects the delayed acceptance", async () => {
  const source = await invite("urns");
  const buyer = await invite("archive");
  await change({ organization: 2 });
  await source.ask((cloud) =>
    cloud.transfer.start({
      params: source.params,
      payload: { organization: "Organization of archive" },
    }),
  );
  const offer = await reviewOffer(buyer, source);
  const advance = env.ENGINE.advanceOwnership;
  using studio = vi.spyOn(env.ENGINE, "advanceOwnership");
  studio.mockImplementationOnce(async (...args) => {
    const outcome = await advance(...args);
    await source.ask((cloud) => cloud.transfer.cancel({ params: source.params }));
    expect(await create(buyer, "catalogue")).toMatchObject({ ok: true });
    return outcome;
  });
  expect(await buyer.visitor.run(() => takeSite(offer))).toMatchObject({ ok: false });
  expect(await source.status()).toMatchObject({ name: offer.name });
  await change({ kind: "private" });
});

it("reclaims an abandoned slot and refuses the delayed transfer after a retry", async () => {
  const source = await invite("canoes");
  const buyer = await invite("marina");
  await change({ organization: 2 });
  await source.ask((cloud) =>
    cloud.transfer.start({
      params: source.params,
      payload: { organization: "Organization of marina" },
    }),
  );
  const offer = await reviewOffer(buyer, source);
  const accept = () => buyer.visitor.run(() => takeSite(offer));
  const advance = env.ENGINE.advanceOwnership;
  using studio = vi.spyOn(env.ENGINE, "advanceOwnership");
  studio.mockImplementationOnce(async (...args) => {
    const outcome = await advance(...args);
    await local.advance("11 minutes");
    expect(await accept()).toMatchObject({ ok: true });
    return outcome;
  });
  expect(await accept()).toMatchObject({ ok: false });
  expect(await source.assignment({ ownership: 1 })).toMatchObject({
    organizationId: buyer.organizationId,
  });
  expect(await create(buyer, "harbor")).toMatchObject({ ok: false });
  await change({ kind: "private" });
});

it("returns a slot immediately after an interrupted advance and still checks capacity on retry", async () => {
  const source = await invite("cider");
  const buyer = await invite("orchard");
  await change({ organization: 2 });
  await source.ask((cloud) =>
    cloud.transfer.start({
      params: source.params,
      payload: { organization: "Organization of orchard" },
    }),
  );
  const offer = await reviewOffer(buyer, source);
  const accept = () => buyer.visitor.run(() => takeSite(offer));
  const advance = env.ENGINE.advanceOwnership;
  using studio = vi.spyOn(env.ENGINE, "advanceOwnership");
  studio.mockImplementationOnce(async (...args) => {
    await advance(...args);
    return { status: "later", reason: "Studio confirmation interrupted." };
  });
  expect(await accept()).toMatchObject({ ok: false });
  expect(await create(buyer, "apples")).toMatchObject({ ok: true });
  expect(await accept()).toMatchObject({ ok: false });
  await change({ organization: 3 });
  expect(await accept()).toMatchObject({ ok: true });
  await change({ kind: "private" });
});
