import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { applyAllowances, readAllowances, reviewAllowances } from "../../src/pages/allowances";
import { chooseAdministrator } from "../../src/pages/people";
import { invite, local, named, openInstallation } from "../cloud";

const limits = {
  kind: "defaults",
  installation: 10,
  organization: 5,
  site: 2,
  reason: "January trial",
} as const;

it("keeps the operator report and both steps of a change out of the hands of a site owner", async () => {
  const { visitor: admin } = await openInstallation();
  const { visitor: owner } = await invite("pottery");
  await expect(owner.run(() => readAllowances({ meter: "search" }))).rejects.toMatchObject({
    isNotFound: true,
  });
  const { revision } = await admin.run(() => readAllowances({ meter: "search" }));
  expect(
    await owner.run(() => reviewAllowances({ meter: "search", ...limits, revision })),
  ).toMatchObject({
    ok: false,
  });
  const review = await admin.run(() => reviewAllowances({ meter: "search", ...limits, revision }));
  expect.assert(review.ok);
  expect(
    await owner.run(() => applyAllowances({ meter: "search", token: review.value.token })),
  ).toMatchObject({ ok: false });
  expect(await admin.run(() => readAllowances({ meter: "search" }))).toMatchObject({ revision });
});

it("requires the reviewing administrator's original grant at commit, even after reappointment", async () => {
  const { visitor: admin } = await openInstallation();
  const kai = await local.visitor({ email: "kai@team.example" });
  const id = kai.accountId;
  expect.assert(id);
  const appoint = async (isOne: boolean) =>
    expect(await admin.run(() => chooseAdministrator({ id, isOne }))).toMatchObject({ ok: true });
  await appoint(true);
  const { revision } = await kai.run(() => readAllowances({ meter: "search" }));
  const review = await kai.run(() => reviewAllowances({ meter: "search", ...limits, revision }));
  expect.assert(review.ok);
  const apply = () =>
    kai.run(() => applyAllowances({ meter: "search", token: review.value.token }));
  const original = env.ENGINE.searchAllowances;
  using engine = vi.spyOn(env.ENGINE, "searchAllowances");
  engine.mockImplementationOnce(async (...args) => {
    await appoint(false);
    return original(...args);
  });
  expect(await apply()).toMatchObject({ ok: false });
  await appoint(true);
  expect(await apply()).toMatchObject({ ok: true, value: { kind: "stale" } });
  expect(await admin.run(() => readAllowances({ meter: "search" }))).toMatchObject({ revision });
});

it("retries a lost acknowledgement once and reviews undo against the new revision", async () => {
  const { visitor, id } = await openInstallation();
  const { revision } = await visitor.run(() => readAllowances({ meter: "search" }));
  const review = await visitor.run(() =>
    reviewAllowances({ meter: "search", ...limits, revision }),
  );
  expect.assert(review.ok);
  const apply = () =>
    visitor.run(() => applyAllowances({ meter: "search", token: review.value.token }));
  const original = env.ENGINE.searchAllowances;
  using engine = vi.spyOn(env.ENGINE, "searchAllowances");
  engine.mockImplementationOnce(async (...args) => {
    await original(...args);
    throw new Error("Lost acknowledgement");
  });
  await expect(apply()).rejects.toThrow("Lost acknowledgement");
  expect(await apply()).toMatchObject({
    ok: true,
    value: { kind: "applied", revision: revision + 1 },
  });
  const current = await visitor.run(() => readAllowances({ meter: "search" }));
  expect(current.revision).toBe(revision + 1);
  expect(current.history[0]).toMatchObject({
    accountId: id,
    reason: limits.reason,
    edit: { site: 2, installation: 10 },
  });
  expect(current.actors).toContainEqual({ id, email: named });
  const undo = await visitor.run(() =>
    reviewAllowances({
      meter: "search",
      kind: "undo",
      revision: current.revision,
      reason: "Sale ended",
    }),
  );
  expect.assert(undo.ok);
  expect(undo.value.policy).toMatchObject({ site: null, organization: null, installation: null });
  expect(
    await visitor.run(() => applyAllowances({ meter: "search", token: undo.value.token })),
  ).toMatchObject({ ok: true, value: { revision: revision + 2 } });
});

it("keeps a recoverable deletion in the review while Engine still owns its assignment", async () => {
  const { visitor: admin } = await openInstallation();
  const shop = await invite("bindery");
  await shop.deploy("one");
  await shop.ask((cloud) => cloud.deletion.start({ params: shop.params }));
  await local.advance("0 minutes");

  const { revision } = await admin.run(() => readAllowances({ meter: "search" }));
  const review = await admin.run(() =>
    reviewAllowances({ meter: "search", ...limits, revision, site: 0 }),
  );
  expect.assert(review.ok);
  expect(review.value.sites).toContainEqual(
    expect.objectContaining({
      projectId: shop.projectId,
      remaining: 0,
    }),
  );
});
