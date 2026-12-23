import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createProjects, initializeProjects } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const project = "weekend-walks";
const owner = { account: "dee", organization: "walkers" };
const member = { account: "kim", organization: owner.organization };
const registry = createProjects(env.DB);
const deadline = () => Date.now() + 60_000;

beforeEach(async () => {
  await initializeProjects(env.DB);
  await registry.createOrganization(owner);
  await registry.setMember({ ...owner, member: member.account, role: "member" });
});

it("gives creators one project and organization admins every project, including future projects", async () => {
  await registry.setMember({ ...owner, member: "jo", role: "admin" });
  await registry.create({ ...member, project });
  await registry.create({ ...owner, project: "other" });
  await expect(registry.list("jo")).resolves.toMatchObject([
    { project: "other", role: "admin" },
    { project, role: "admin" },
  ]);
  await expect(registry.list("kim")).resolves.toMatchObject([{ project, role: "admin" }]);
  await expect(
    registry.authorize({ actor: member, project: "other", scope: "source.read" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(registry.create({ ...member, project: "other" })).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    registry.create({ ...owner, account: "joan", project: "orphan" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    registry.authorize({ actor: owner, project: "orphan", scope: "manage" }),
  ).rejects.toMatchObject({ status: 403 });
});

it("leaves one owner when two owners try to remove each other", async () => {
  await registry.setMember({ ...owner, member: "kim", role: "owner" });
  const results = await Promise.allSettled([
    registry.setMember({ ...owner, member: "kim", role: null }),
    registry.setMember({ ...member, member: "dee", role: null }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const owners = [
    ...(await registry.organizations("dee")),
    ...(await registry.organizations("kim")),
  ];
  expect(owners).toEqual([{ organization: "walkers", role: "owner" }]);
  const account = (await registry.organizations("dee")).length ? "dee" : "kim";
  await expect(
    registry.setMember({ ...owner, account, member: account, role: "member" }),
  ).rejects.toMatchObject({ status: 409 });
});

it("does not revive grants or credentials when a member rejoins", async () => {
  await registry.createOrganization({ account: "kim", organization: "personal" });
  await registry.create({ account: "kim", organization: "personal", project: "mine" });
  await registry.create({ ...member, project, source: "src/a" });
  const { credential } = await registry.issueCredential({
    account: "kim",
    project,
    scopes: ["source.read"],
    expiresAt: deadline(),
  });
  await registry.setMember({ ...owner, member: "kim", role: null });
  await registry.setMember({ ...owner, member: "kim", role: "member" });
  await expect(registry.list("kim")).resolves.toMatchObject([{ project: "mine", role: "admin" }]);
  await expect(
    registry.authorize({ actor: { credential }, project, scope: "source.read" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    registry.authorize({ actor: owner, project, scope: "source.read" }),
  ).resolves.toMatchObject({ project: { source: "src/a" } });
});

it("limits outside developers to their project and revokes their credentials when their grant is removed", async () => {
  const { revision } = await registry.create({ ...owner, project });
  const actor = { account: "agency" };
  const granted = await registry.grant({
    ...owner,
    project,
    revision,
    member: "agency",
    role: "builder",
  });
  await expect(registry.authorize({ actor, project, scope: "preview" })).resolves.toMatchObject({
    role: "builder",
    scopes: ["source.read", "source.write", "preview"],
  });
  await expect(
    registry.create({ ...actor, organization: "walkers", project: "unrelated" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    registry.issueCredential({ ...actor, project, scopes: ["publish"], expiresAt: deadline() }),
  ).rejects.toMatchObject({ status: 403 });
  const { credential } = await registry.issueCredential({
    ...actor,
    project,
    scopes: ["preview"],
    expiresAt: deadline(),
  });
  const revoked = await registry.grant({
    ...owner,
    project,
    revision: granted.revision,
    member: "agency",
    role: null,
  });
  await registry.grant({
    ...owner,
    project,
    revision: revoked.revision,
    member: "agency",
    role: "publisher",
  });
  await expect(
    registry.authorize({ actor: { credential }, project, scope: "preview" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(registry.authorize({ actor, project, scope: "publish" })).resolves.toMatchObject({
    role: "publisher",
  });
});

it("checks the project and permissions of a deployment credential on each use", async () => {
  const { revision } = await registry.create({ ...owner, project });
  await registry.create({ ...owner, project: "other" });
  const { id, credential } = await registry.issueCredential({
    ...owner,
    project,
    scopes: ["source.write"],
    expiresAt: deadline(),
  });
  const actor = { credential };
  await expect(
    registry.authorize({ actor, project, scope: "source.write" }),
  ).resolves.toMatchObject({
    account: "dee",
    scopes: ["source.write"],
  });
  await expect(registry.markPublished({ actor, project, revision })).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    registry.update({ actor, project: "other", revision, source: "src/b" }),
  ).rejects.toMatchObject({ status: 403 });
  await registry.revokeCredential({ ...owner, project, id });
  await expect(
    registry.update({ actor, project, revision, source: "src/b" }),
  ).rejects.toMatchObject({ status: 403 });
});

it("rejects a queued publish after the issuer loses admin rights", async () => {
  await registry.setMember({ ...owner, member: "kim", role: "admin" });
  const { revision } = await registry.create({ ...owner, project });
  const { credential } = await registry.issueCredential({
    ...member,
    project,
    scopes: ["publish"],
    expiresAt: deadline(),
  });
  await registry.setMember({ ...owner, member: "kim", role: "member" });
  await registry.setMember({ ...owner, member: "kim", role: "admin" });
  await expect(
    registry.markPublished({ actor: { credential }, project, revision }),
  ).rejects.toMatchObject({ status: 403 });
});

it("commits exactly one competing change based on a reviewed revision", async () => {
  const { revision } = await registry.create({ ...owner, project, source: "src/a" });
  const change = { actor: owner, project, revision };
  const results = await Promise.allSettled([
    registry.update({ ...change, source: "src/b" }),
    registry.markPublished(change),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.find((r) => r.status === "rejected")?.reason).toMatchObject({ status: 409 });
  const current = await registry.authorize({ ...change, scope: "source.read" });
  expect(current.project.revision).toBe(2);
  expect(current.project.source).toBe(current.project.published ? "src/a" : "src/b");
});

afterEach(() => vi.useRealTimers());

it("rejects credentials at the exact deadline without a cleanup run", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const expiresAt = deadline();
  await registry.create({ ...owner, project });
  const { credential } = await registry.issueCredential({
    ...owner,
    project,
    scopes: ["preview"],
    expiresAt,
  });
  const read = () => registry.authorize({ actor: { credential }, project, scope: "preview" });
  await expect(read()).resolves.toMatchObject({ account: "dee" });
  vi.setSystemTime(expiresAt);
  await expect(read()).rejects.toMatchObject({ status: 403 });
});

it("keeps unauthorized and stale grant changes out of the project", async () => {
  const { revision } = await registry.create({ ...owner, project });
  const request = { project, revision, member: "staff" };
  await expect(registry.grant({ ...request, account: "kim", role: "admin" })).rejects.toMatchObject(
    { status: 403 },
  );
  const staff = await registry.grant({ ...owner, ...request, role: "staff" });
  await expect(registry.grant({ ...owner, ...request, role: "admin" })).rejects.toMatchObject({
    status: 409,
  });
  const actor = { account: "staff" };
  await expect(registry.authorize({ actor, project, scope: "source.read" })).rejects.toMatchObject({
    status: 403,
  });
  await expect(registry.authorize({ actor, project, scope: "staff" })).resolves.toMatchObject({
    project: staff,
    role: "staff",
  });
});

it("keeps an organization's inherited access after a project admin removes its grant", async () => {
  const { revision } = await registry.create({ ...member, project });
  await registry.grant({ ...member, project, revision, member: "dee", role: null });
  await expect(
    registry.authorize({ actor: owner, project, scope: "manage" }),
  ).resolves.toMatchObject({ role: "admin" });
});
