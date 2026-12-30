import { DeployKeyRefused, NoProject } from "@repo/cloud-contract";
import { isNotFound } from "@tanstack/react-router";
import { expect, it } from "vitest";

import { openOrganization } from "../../src/pages/people";
import { addDeployKey } from "../../src/pages/settings";
import { openSite, readReleases, publishPreview } from "../../src/pages/site";
import { readSites } from "../../src/pages/sites";
import {
  before,
  commandOf,
  grant,
  invite,
  join,
  local,
  login,
  openInstallation,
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

it("lets a preview builder save source without pulling source or deploying", async () => {
  const owner = await invite("flowers", []);
  const { params, ask, accountId } = owner;
  await grant(owner, accountId, "previews.create");
  const build = await upload(ask, params, "one");
  expect(await ask((cloud) => cloud.source.open({ params }))).toEqual({ newest: null });
  await expect(
    ask((cloud) => cloud.source.find({ params, payload: { release: null } })),
  ).rejects.toThrow(NoProject);
  await expect(
    ask((cloud) => cloud.project.deploy({ params, payload: { build } })),
  ).rejects.toThrow(NoProject);
  expect(await ask((cloud) => cloud.project.preview({ params, payload: { build } }))).toMatchObject(
    { build },
  );
  await expect(ask((cloud) => cloud.project.previews({ params }))).rejects.toThrow(NoProject);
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
  const { id } = await ask((cloud) => cloud.project.preview({ params, payload: { build } }));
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

it("closes a revoked backup door without ending another member's door or changing staff", async () => {
  const owner = await invite("doors");
  const { params } = owner;
  await owner.deploy("one");
  const email = "archivist@example.com";
  await owner.setStaff(email);
  const member = await join(owner, email, "member");
  const revoke = await grant(owner, member.id, "data.export");
  const backup = async ({ ask }: Pick<typeof owner, "ask">) => {
    const { url, headers } = await ask((cloud) => cloud.data.openBackupDoor({ params }));
    return async () => (await fetch(`${url}/deploy/backup`, { headers })).status;
  };
  const one = await backup(member);
  const two = await backup(owner);
  expect(await one()).toBe(200);
  await revoke();
  expect(await one()).toBe(404);
  expect(await two()).toBe(200);
  expect(await owner.isOnStaff(email)).toBe(true);
});

it("does not resume an approval whose permission ended while a secret was missing", async () => {
  const owner = await invite("late-secret");
  const approver = await join(owner, "publisher@example.com", "member");
  const revoke = await grant(owner, approver.id, "releases.publish");
  const { params, ask } = owner;
  const build = await owner.upload("shop");
  const { id } = await ask((cloud) => cloud.project.preview({ params, payload: { build } }));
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
