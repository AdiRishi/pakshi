import { expect, it } from "vitest";

import { chooseAdministrator, openOrganization } from "../../src/pages/people";
import { site } from "../../src/site";
import { grant, invite, type Invited, join, openInstallation } from "../cloud";
import { draw } from "../draw";

async function openEditor({ visitor, organizationId: id, params }: Invited, account: string) {
  const { members } = await visitor.run(() => openOrganization({ id }));
  const member = members.find(({ accountId }) => accountId === account);
  expect.assert(member);
  const address = `/organizations/${id}/permissions/${params.project}/${member.id}`;
  const { html, text } = await draw(visitor, address);
  const boxes = html.matchAll(/<button([^>]*role="checkbox"[^>]*)>.*?<label[^>]*>([^<]*)</gu);
  const permissions = Array.from(boxes, ([, state = "", label = ""]) => ({
    label,
    isAllowed: state.includes('aria-checked="true"'),
    isLocked: / disabled(?:=|\s|$)/u.test(state),
  }));
  const labels = (kept: typeof permissions) => kept.map(({ label }) => label);
  return {
    address,
    text,
    allowed: labels(permissions.filter(({ isAllowed }) => isAllowed)),
    open: labels(permissions.filter(({ isLocked }) => !isLocked)),
  };
}

it("leads an owner without access to a site to what each person may do there", async () => {
  const owner = await invite("meadow", []);
  const { visitor, organizationId: id, params, accountId } = owner;
  const member = await join(owner, "sam@example.com", "member", ["previews.create"]);
  const people = `/organizations/${id}/permissions/${params.project}`;

  const organization = await draw(visitor, `/organizations/${id}`);
  expect(organization.html).toContain(`href="${people}"`);
  expect(organization.html).not.toContain(`href="/sites/${params.project}"`);

  const list = await draw(visitor, people);
  expect(list.text).toMatch(
    /meadow \(you\) .*Owner No permissions sam@example\.com .*1 permission/u,
  );
  expect(list.text).toContain("never give access to its Studio");

  const theirs = await openEditor(owner, member.id);
  expect(theirs.allowed).toEqual(["Create previews"]);
  expect((await openEditor(owner, accountId)).allowed).toEqual([]);
  await grant(owner, accountId, "releases.deploy");
  expect((await openEditor(owner, accountId)).allowed).toEqual(["Deploy to production"]);

  for (const address of [people, theirs.address])
    expect((await draw(member.visitor, address)).text).toContain("This page isn&#x27;t here");
  expect((await draw(member.visitor, `/organizations/${id}`)).html).not.toContain(people);
});

it("offers only the removal of permissions for somebody who is blocked", async () => {
  const owner = await invite("pasture", []);
  const member = await join(owner, "lee@example.com", "member", ["data.export"]);
  const { visitor: operator } = await openInstallation();
  await operator.run(() => site.system.accounts.block(member.id));

  const { text, allowed, open } = await openEditor(owner, member.id);
  expect(text).toContain("account is blocked");
  expect(allowed).toEqual(["Copy all data"]);
  expect(open).toEqual(["Copy all data"]);
});

it("says that somebody has left instead of showing an editor for them", async () => {
  const owner = await invite("heath", []);
  const { visitor, organizationId: id, params } = owner;
  const address = `/organizations/${id}/permissions/${params.project}/${crypto.randomUUID()}`;
  expect((await draw(visitor, address)).text).toContain("isn&#x27;t in the organization any more");
});

it("doesn't offer site creation or link to a member's site for an operator without grants", async () => {
  const owner = await invite("rise");
  const { visitor } = await openInstallation();
  const home = "/sites/rise-site";
  for (const page of ["/sites", `/organizations/${owner.organizationId}`]) {
    expect((await draw(visitor, page)).html).not.toContain('href="/sites/new"');
  }
  const person = await draw(visitor, `/people/${owner.accountId}`);
  expect(person.text).toContain("rise-site");
  expect(person.html).not.toContain(`href="${home}"`);
  expect((await draw(visitor, home)).text).toContain("This page isn&#x27;t here");
});

it("keeps an operator's own organization separate from the sites they can open", async () => {
  const owner = await invite("hollow", []);
  const { visitor: operator } = await openInstallation();
  const { visitor, accountId, organizationId } = owner;
  expect(
    await operator.run(() => chooseAdministrator({ id: accountId, isOne: true })),
  ).toMatchObject({ ok: true });
  const organization = await draw(visitor, `/organizations/${organizationId}`);
  expect(organization.html).toContain('href="/sites/new"');
  expect(organization.html).not.toContain('href="/sites/hollow-site"');
  await grant(owner, accountId, "site.read");
  const person = await draw(visitor, `/people/${accountId}`);
  expect(person.html).toContain('href="/sites/hollow-site"');
});
