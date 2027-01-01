import { expect, it, vi } from "vitest";

import { reconcileClaims } from "../../src/projects/succession";
import { site } from "../../src/site";
import { intercept, local } from "../cloud";
import { acceptedClaim } from "../succession";

async function restoreBeforeRequest({
  owner,
  claim,
  project,
}: Awaited<ReturnType<typeof acceptedClaim>>) {
  await owner.run(() =>
    site.system.batch((data) => {
      data.projects.update(project.projectId, { studioClaim: null });
      data.studioClaims.delete(claim.id, { forever: true });
    }),
  );
}

it("starts over with notices and a fresh wait after a console restore loses the request", async () => {
  const fixture = await acceptedClaim("rewound");
  const { owner, claim, input, view, confirm, change, ready, studioInvitation } = fixture;
  using restored = vi.spyOn(site.system, "restoreId");
  restored.mockResolvedValue("after restore");
  expect(await change(owner, ready)).toMatchObject({ ok: false });
  await restoreBeforeRequest(fixture);
  expect(await confirm(owner, input)).toMatchObject({ ok: true });
  const fresh = (await view()).claim;
  expect.assert(fresh && fresh.id !== claim.id && claim.deadline);
  expect(fresh).toMatchObject({ state: "waiting", invitation: null, canReview: false });
  expect(fresh.deadline?.getTime()).toBe(claim.deadline.getTime() + 86_400_000);
  expect(await local.emails()).toContainEqual(
    expect.objectContaining({ to: claim.displaced, text: expect.stringContaining(fresh.id) }),
  );
  expect(studioInvitation()).toBeNull();
  expect(await change(owner, ready)).toMatchObject({ ok: false });
});

it("refuses a fresh request after the console loses sight of a Studio objection", async () => {
  const fixture = await acceptedClaim("disputed");
  const { owner, confirm, input, objectInStudio } = fixture;
  objectInStudio();
  using restored = vi.spyOn(site.system, "restoreId");
  restored.mockResolvedValue("after restore");
  await restoreBeforeRequest(fixture);
  expect(await confirm(owner, input)).toMatchObject({ ok: false });
});

async function interruptObjection({
  operator,
  change,
  review,
}: Awaited<ReturnType<typeof acceptedClaim>>) {
  const resume = intercept(({ url }) =>
    url.endsWith("/deploy/studio-succession")
      ? Response.json({ refused: "Studio unavailable." }, { status: 422 })
      : undefined,
  );
  expect(await change(operator, { ...review, choice: "object" })).toMatchObject({ ok: false });
  resume();
}

it("retries a missed freeze in Studio without replaying an approved grant", async () => {
  const fixture = await acceptedClaim("interrupted");
  const { owner, change, ready, view, studioInvitation } = fixture;
  await interruptObjection(fixture);
  expect(studioInvitation()).not.toBeNull();
  expect(await change(owner, ready)).toMatchObject({ ok: false });
  await owner.run(reconcileClaims);
  expect(studioInvitation()).toBeNull();
  expect(await view()).toMatchObject({ claim: { state: "frozen", invitation: null } });
  expect(await change(owner, ready)).toMatchObject({ ok: false });
});

it("keeps a console objection when the console is restored before Studio gets it", async () => {
  const fixture = await acceptedClaim("lostfreeze");
  const { owner, confirm, input, studioInvitation } = fixture;
  await interruptObjection(fixture);
  using restored = vi.spyOn(site.system, "restoreId");
  restored.mockResolvedValue("after restore");
  await restoreBeforeRequest(fixture);
  expect(await confirm(owner, input)).toMatchObject({ ok: false });
  expect(studioInvitation()).toBeNull();
});

it("keeps a missed objection when a console backup still has the earlier approval", async () => {
  const fixture = await acceptedClaim("approved");
  const { owner, change, ready, claim, view, studioInvitation } = fixture;
  await interruptObjection(fixture);
  using restored = vi.spyOn(site.system, "restoreId");
  restored.mockResolvedValue("after restore");
  await owner.run(() =>
    site.system.data.studioClaims.update(claim.id, {
      state: "reviewed",
      outcome: null,
    }),
  );
  expect(await view()).toMatchObject({ claim: { state: "frozen", invitation: null } });
  expect(studioInvitation()).toBeNull();
  expect(await change(owner, ready)).toMatchObject({ ok: false });
});
