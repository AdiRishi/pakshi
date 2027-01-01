import { DeployKeyRefused, NoProject } from "@repo/cloud-contract";
import { isNotFound } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { checkCode } from "../../src/blocks/sign-in-actions";
import { openDoor, openFrame } from "../../src/pages/frame";
import { addMember, openOrganization, takeOut } from "../../src/pages/people";
import { addDeployKey } from "../../src/pages/settings";
import {
  openPreviewLink,
  openSite,
  publishPreview,
  readPreviewEmails,
  readReleases,
} from "../../src/pages/site";
import { readSites } from "../../src/pages/sites";
import {
  accept,
  before,
  commandOf,
  grant,
  intercept,
  invite,
  type Invited,
  join,
  local,
  login,
  openInstallation,
  showBuild,
  signInCode,
  sitesOf,
  upload,
} from "../cloud";
import { draw } from "../draw";

it("reserves hosting work for explicit grants, even for owners and operators", async () => {
  const owner = await invite("orchard", []);
  const member = await join(owner, "grower@example.com", "member");
  const operator = await openInstallation();
  const { params, organizationId: id } = owner;
  const name = params.project;
  for (const { visitor, ask } of [
    owner,
    member,
    { ...operator, ...(await login(operator.visitor, "desk")) },
  ]) {
    await expect(ask((cloud) => cloud.project.status({ params }))).rejects.toThrow(NoProject);
    await expect(visitor.run(() => openSite({ name }))).rejects.toSatisfy(isNotFound);
    expect(await sitesOf(visitor)).not.toContain(name);
    expect(await ask((cloud) => cloud.account.projects())).not.toContainEqual({ name });
  }
  const organization = await draw(owner.visitor, `/organizations/${id}`);
  expect(organization.text).toContain(name);
  expect(organization.html).not.toContain(`href="/sites/${name}"`);
  expect((await owner.visitor.run(() => openOrganization({ id }))).managedSites).toEqual([
    { name },
  ]);
  const revoke = await grant(owner, member.id, "site.read");
  expect(await sitesOf(member.visitor)).toEqual([name]);
  expect(await member.ask((cloud) => cloud.project.status({ params }))).toMatchObject({ name });
  await expect(member.visitor.run(() => readReleases({ name, cursor: null }))).rejects.toSatisfy(
    isNotFound,
  );
  await revoke();
  expect(
    await member.visitor.run(() =>
      readSites({
        isWaiting: false,
        search: "orch",
        organization: null,
        state: null,
        cursor: null,
      }),
    ),
  ).toMatchObject({ items: [], total: 0 });
});

it("limits a connected builder to the previews and reviews granted on one live site", async () => {
  const owner = await invite("flowers");
  const other = await invite("books");
  await owner.deploy("one");
  await other.deploy("two");

  const email = "builder@pakshi-installation.example";
  const visitor = await local.visitor();
  const code = await signInCode(visitor, email);
  expect.assert(code);
  await visitor.run(() => checkCode({ code, returnTo: "/sites" }));
  expect(await visitor.run(() => openDoor())).toMatchObject({ signedIn: true });
  expect(await sitesOf(visitor)).toEqual([]);
  const { id } = await visitor.run(() => openFrame());
  const { ask } = await login(visitor, "builder's laptop");
  expect(await ask((cloud) => cloud.account.projects())).toEqual([]);

  const { params, organizationId: organization } = owner;
  expect(
    await owner.visitor.run(() => addMember({ organization, email, role: "member" })),
  ).toMatchObject({ ok: true });
  await accept(visitor, organization);
  const stopBuilding = await grant(owner, id, "previews.create");
  await expect(upload(ask, other.params, "one")).rejects.toThrow(NoProject);
  const build = await upload(ask, params, "two");
  expect(await ask((cloud) => cloud.source.open({ params }))).toEqual({ newest: null });
  await expect(
    ask((cloud) => cloud.source.find({ params, payload: { release: null } })),
  ).rejects.toThrow(NoProject);
  await expect(
    ask((cloud) => cloud.project.deploy({ params, payload: { build } })),
  ).rejects.toThrow(NoProject);
  const preview = await ask((cloud) => cloud.project.preview({ params, payload: { build } }));
  expect(await (await fetch(preview.address)).json()).toMatchObject({ page: "two" });
  await expect(ask((cloud) => cloud.project.previews({ params }))).rejects.toThrow(NoProject);
  const selection = { name: params.project, id: preview.id };
  const review = () => visitor.run(() => openPreviewLink(selection));
  expect(await review()).toMatchObject({ ok: false });
  expect(await visitor.run(() => publishPreview({ ...selection, replaces: 1 }))).toMatchObject({
    ok: false,
  });
  const domain = { ...params, hostname: "www.flowers.example" };
  await expect(
    ask((cloud) => cloud.domains.connect({ params: domain, payload: { main: false } })),
  ).rejects.toThrow(NoProject);

  await showBuild(owner, "one");
  const stopReviewing = await grant(owner, id, "previews.review");
  const link = await review();
  expect.assert(link.ok);
  expect(new URL(link.value.url).origin).toBe(preview.studio);
  expect(await visitor.run(() => readPreviewEmails({ ...selection, skip: 0 }))).toMatchObject({
    ok: false,
  });
  await stopReviewing();
  expect(await review()).toMatchObject({ ok: false });
  await stopBuilding();
  await expect(upload(ask, params, "two")).rejects.toThrow(NoProject);
  expect(await owner.page()).toBe("one");
  expect(await other.page()).toBe("two");
});

it("does not revive an outstanding deployment when the owner reissues the permission", async () => {
  const owner = await invite("pears", []);
  const revoke = await grant(owner, owner.accountId, "releases.deploy");
  await owner.want(await owner.upload("one"));
  await revoke();
  await grant(owner, owner.accountId, "releases.deploy");
  await local.advance("0 minutes");
  expect(await owner.page()).toBeNull();
  await owner.deploy("two");
  expect(await owner.page()).toBe("two");
});

it("keeps a deploy key within its original grants and ends it with the issuing grant", async () => {
  const owner = await invite("keyholder", ["site.read"]);
  const { visitor, params, accountId } = owner;
  const revoke = await grant(owner, accountId, "deployKeys.manage");
  const made = await visitor.run(() => addDeployKey({ name: params.project, keyName: "CI" }));
  if (!made.ok) throw new Error(made.message);
  const ci = commandOf(await local.visitor(), made.value);
  await grant(owner, accountId, "releases.deploy");
  await expect(upload(ci, params, "one")).rejects.toThrow(DeployKeyRefused);
  const status = () => ci((cloud) => cloud.project.status({ params }));
  expect(await status()).toMatchObject({ name: params.project });
  await revoke();
  await grant(owner, accountId, "deployKeys.manage");
  await expect(status()).rejects.toThrow(DeployKeyRefused);
});

it("keeps a secret list private when its grant changes while the host answers", async () => {
  const owner = await invite("wren", ["releases.deploy"]);
  await owner.deploy("one");
  const { params, ask, accountId } = owner;
  const revoke = await grant(owner, accountId, "secrets.read");
  before("/secrets", async () => {
    await revoke();
    await grant(owner, accountId, "secrets.read");
  });
  const list = () => ask((cloud) => cloud.secrets.list({ params }));
  await expect(list()).rejects.toThrow(NoProject);
  expect(await list()).toMatchObject({ site: [] });
});

it("requires permission to set a secret as part of preview publication", async () => {
  const owner = await invite("missing-values", [
    "previews.create",
    "releases.publish",
    "secrets.read",
  ]);
  const { params, ask, visitor } = owner;
  const build = await owner.upload("shop");
  const { id } = await ask((cloud) =>
    cloud.project.preview({ params, payload: owner.saved(build) }),
  );
  const publish = () =>
    visitor.run(() =>
      publishPreview({
        name: params.project,
        id,
        replaces: null,
        secrets: [{ name: "WEATHER_KEY", value: "sunny", reader: "site" }],
      }),
    );
  expect(await publish()).toMatchObject({ ok: false, code: "refused" });
  expect(await ask((cloud) => cloud.secrets.list({ params }))).toMatchObject({ site: [] });
  await grant(owner, owner.accountId, "secrets.set");
  expect(await publish()).toMatchObject({ ok: true });
  await local.advance("0 minutes");
  expect(await owner.page()).toBe("shop");
});

/** Gives what the Runtime answers to this person's key for a backup. */
async function openBackup({ ask }: Pick<Invited, "ask">, { params }: Pick<Invited, "params">) {
  const { url, headers } = await ask((cloud) => cloud.data.openBackupDoor({ params }));
  return async () => (await fetch(`${url}/deploy/backup`, { headers })).status;
}

it("closes a revoked backup door without ending another member's door or changing staff", async () => {
  const owner = await invite("doors");
  await owner.deploy("one");
  const email = "archivist@example.com";
  await owner.setStaff(email);
  const member = await join(owner, email, "member");
  const revoke = await grant(owner, member.id, "data.export");
  const one = await openBackup(member, owner);
  const two = await openBackup(owner, owner);
  expect(await one()).toBe(200);
  await revoke();
  expect(await one()).toBe(404);
  expect(await two()).toBe(200);
  expect(await owner.isOnStaff(email)).toBe(true);
});

it("closes a revoked door after the request was lost, but not the door of a later grant", async () => {
  const owner = await invite("lost-revoke");
  await owner.deploy("one");
  const member = await join(owner, "copyist@example.com", "member");
  const revoke = await grant(owner, member.id, "data.export");
  const revoked = await openBackup(member, owner);
  const colleague = await openBackup(owner, owner);
  const preview = await showBuild(owner, "two");

  using service = vi.spyOn(env.ENGINE, "closeDoors");
  service.mockImplementation(() => new Promise(() => {}));
  await Promise.race([revoke(), vi.waitFor(() => expect(service).toHaveBeenCalled())]);
  await expect(openBackup(member, owner)).rejects.toThrow(NoProject);
  expect(await revoked()).toBe(200);
  service.mockRestore();

  await grant(owner, member.id, "data.export");
  const granted = await openBackup(member, owner);
  await local.advance("2 minutes");
  expect(await revoked()).toBe(404);
  expect(await colleague()).toBe(200);
  expect(await granted()).toBe(200);
  expect((await fetch(preview.address)).status).toBe(200);
});

it("closes a departed member's doors on every site, also where the host failed at first", async () => {
  const owner = await invite("leavers");
  const second = await invite("leavers-annex");
  await owner.deploy("one");
  await second.deploy("two");
  const { organizationId: organization, visitor } = owner;
  await second.visitor.run(() =>
    addMember({
      organization: second.organizationId,
      email: "leavers@example.com",
      role: "owner",
    }),
  );
  await accept(visitor, second.organizationId);
  await grant(second, owner.accountId, "site.read");
  expect(
    await owner.ask((cloud) =>
      cloud.transfer.start({
        params: second.params,
        payload: { organization: "Organization of leavers" },
      }),
    ),
  ).toMatchObject({ hasMoved: true });

  const email = "drifter@example.com";
  const member = await join(owner, email, "member", ["data.export"]);
  await grant(owner, member.id, "data.export", second.params.project);
  const failed = await openBackup(member, owner);
  const closed = await openBackup(member, second);
  const colleague = await openBackup(owner, owner);
  const { members } = await visitor.run(() => openOrganization({ id: organization }));
  const id = members.find(({ accountId }) => accountId === member.id)?.id ?? "";
  const preview = await showBuild(owner, "two");

  const recover = intercept(({ url }) =>
    decodeURIComponent(url).includes(`${owner.projectId}/pakshi/deployers/`)
      ? new Response("Unavailable", { status: 503 })
      : undefined,
  );
  expect(await visitor.run(() => takeOut({ organization, id }))).toMatchObject({ ok: true });
  expect(await closed()).toBe(404);
  expect(await failed()).toBe(200);
  expect((await fetch(preview.address)).status).toBe(404);
  recover();

  await visitor.run(() => addMember({ organization, email, role: "member" }));
  await accept(member.visitor, organization);
  await grant(owner, member.id, "data.export");
  const returned = await openBackup(member, owner);
  await local.advance("2 minutes");
  expect(await failed()).toBe(404);
  expect(await colleague()).toBe(200);
  expect(await returned()).toBe(200);
});

it("does not resume an approval whose permission ended while a secret was missing", async () => {
  const owner = await invite("late-secret");
  const approver = await join(owner, "publisher@example.com", "member");
  const revoke = await grant(owner, approver.id, "releases.publish");
  const { params, ask } = owner;
  const build = await owner.upload("shop");
  const { id } = await ask((cloud) =>
    cloud.project.preview({ params, payload: owner.saved(build) }),
  );
  const publish = await approver.visitor.run(() =>
    publishPreview({ name: params.project, id, replaces: null }),
  );
  expect(publish).toMatchObject({ ok: true });
  await local.advance("0 minutes");
  expect((await owner.status()).refused).toMatchObject({ build });
  await revoke();
  await grant(owner, approver.id, "releases.publish");
  await ask((cloud) =>
    cloud.secrets.set({
      params: { ...params, name: "WEATHER_KEY" },
      payload: { value: "sunny", reader: "site" },
    }),
  );
  await local.advance("0 minutes");
  expect(await owner.status()).toMatchObject({ live: null, working: null, refused: null });
});
