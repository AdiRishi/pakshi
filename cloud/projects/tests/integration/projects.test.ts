import { env } from "cloudflare:workers";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";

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

it("gives creators their own project and organization admins every project", async () => {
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
  await expect(
    registry.create({ ...owner, account: "joan", project: "orphan" }),
  ).rejects.toMatchObject({ status: 403 });
});

it("keeps at least one owner in an organization", async () => {
  await registry.setMember({ ...owner, member: "kim", role: "owner" });
  await registry.setMember({ ...owner, member: "kim", role: null });
  for (const role of ["member", null] as const)
    await expect(registry.setMember({ ...owner, member: "dee", role })).rejects.toMatchObject({
      status: 409,
    });
  await expect(registry.organizations("dee")).resolves.toEqual([
    { organization: "walkers", role: "owner" },
  ]);
});

it("accepts a deployment credential for its project and scopes until it expires", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  await registry.create({ ...owner, project });
  await registry.create({ ...owner, project: "other" });
  const expiresAt = deadline();
  const { credential } = await registry.issueCredential({
    ...owner,
    project,
    scopes: ["source.write"],
    expiresAt,
  });
  const use = (target: string, scope: "source.write" | "publish") =>
    registry.authorize({ actor: { credential }, project: target, scope });
  await expect(use(project, "source.write")).resolves.toMatchObject({ scopes: ["source.write"] });
  await expect(use(project, "publish")).rejects.toMatchObject({ status: 403 });
  await expect(use("other", "source.write")).rejects.toMatchObject({ status: 403 });
  vi.setSystemTime(expiresAt);
  await expect(use(project, "source.write")).rejects.toMatchObject({ status: 403 });
});

it("limits outside developers to their role, and ends their credentials with their grant", async () => {
  let { revision } = await registry.create({ ...owner, project });
  const grant = async (role: "builder" | null) => {
    ({ revision } = await registry.grant({ ...owner, project, revision, member: "agency", role }));
  };
  const actor = { account: "agency" };
  const issue = (scope: "publish" | "source.write") =>
    registry.issueCredential({ ...actor, project, scopes: [scope], expiresAt: deadline() });
  await grant("builder");
  await expect(registry.authorize({ actor, project, scope: "publish" })).rejects.toMatchObject({
    status: 403,
  });
  await expect(issue("publish")).rejects.toMatchObject({ status: 403 });
  const { credential } = await issue("source.write");
  await grant(null);
  await grant("builder");
  await expect(
    registry.authorize({ actor: { credential }, project, scope: "source.write" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    registry.authorize({ actor, project, scope: "source.write" }),
  ).resolves.toMatchObject({ role: "builder" });
});
