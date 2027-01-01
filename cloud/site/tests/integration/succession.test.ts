import { expect, it, vi } from "vitest";

import { chooseAdministrator, openOrganization, setRole } from "../../src/pages/people";
import { takeSite } from "../../src/pages/site";
import { site } from "../../src/site";
import { join, local, invite, reviewOffer } from "../cloud";
import { draw } from "../draw";
import { acceptedClaim, checkSuccession, recovery } from "../succession";

checkSuccession("private");

it("refuses the same claimant after losing and regaining ownership", async () => {
  const { project, owner, ready, change } = await acceptedClaim("terms");
  const organization = project.organizationId;
  const { members } = await project.visitor.run(() => openOrganization({ id: organization }));
  const claimant = members.find((member) => member.accountId === owner.accountId);
  expect.assert(claimant);
  for (const role of ["member", "owner"] as const)
    expect(
      await project.visitor.run(() => setRole({ organization, id: claimant.id, role })),
    ).toMatchObject({ ok: true });
  expect(await change(owner, ready)).toMatchObject({ ok: false });
});

it("requires a different reviewer and keeps a claim open when notices fail", async () => {
  const { project, owner, operator, change, start, confirm, view, url } = await recovery("notices");
  const agency = await join(project, "agency@example.com", "member", [
    "releases.deploy",
    "domains.manage",
  ]);
  const id = owner.accountId;
  expect.assert(id);
  expect(await operator.run(() => chooseAdministrator({ id, isOne: true }))).toMatchObject({
    ok: true,
  });
  const send = site.system.email.send.bind(site.system.email);
  using queue = vi.spyOn(site.system.email, "send");
  queue.mockImplementation(async (message) => {
    if (!message.secret) throw new Error("Notice delivery failed.");
    await send(message);
  });
  const { deadline, review, claim } = await start();
  expect(claim.failed).toBeGreaterThan(0);
  expect((await draw(owner, url)).text).toContain("notices could not be queued");
  using clock = vi.spyOn(site, "now");
  clock.mockReturnValue(deadline);
  expect(await change(owner, review)).toMatchObject({ ok: false });
  expect(await change(agency.visitor, review)).toMatchObject({ ok: false });
  expect(await change(operator, { ...review, verified: false })).toMatchObject({ ok: false });
  expect(await confirm(operator, { ...review, choice: "invite" })).toEqual({
    go: null,
    ok: true,
    value: { sent: false },
  });
  expect(await view()).toMatchObject({ claim: { delivery: "queued" } });
  const sent = (await local.emails()).findLast((one) => one.to === claim.email);
  expect(sent?.text).toContain("/studio/succession#");
  expect(await confirm(owner, { ...review, operator: false, choice: "cancel" })).toMatchObject({
    ok: true,
  });
  expect(await view()).toMatchObject({ claim: null });
});

it("ends the claim when the project moves to another organization", async () => {
  const { project, owner, start, change } = await recovery("past");
  const { review } = await start();
  const recipient = await invite("recipient");
  await project.ask((cloud) =>
    cloud.transfer.start({
      params: project.params,
      payload: { organization: "Organization of recipient" },
    }),
  );
  const offer = await reviewOffer(recipient, project);
  expect(await recipient.visitor.run(() => takeSite(offer))).toMatchObject({ ok: true });
  expect(await change(owner, { ...review, operator: false, choice: "cancel" })).toMatchObject({
    ok: false,
  });
  const page = await draw(
    recipient.visitor,
    `/organizations/${recipient.organizationId}/recovery/${review.name}`,
  );
  expect(page.text).toContain("Request a replacement");
  expect(page.text).not.toContain("maya@birds.example");
});
