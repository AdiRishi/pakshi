import { createPreviews } from "@repo/previews";
import { createProjects, initializeProjects } from "@repo/projects";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { createTransfers } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const projects = createProjects(env.DB);
const transfers = createTransfers(env.DB);
const project = "weekend-walks";
const agency = { account: "lee", organization: "agency" };
const developer = { account: "kim", organization: "agency" };
const client = { account: "mo", organization: "walkers" };
const other = { account: "fay", organization: "hikers" };
const expiresAt = Date.UTC(2027, 0, 1, 14);
const offer = { actor: developer, project, revision: 1, expiresAt };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2027, 0, 1, 12) });
  await initializeProjects(env.DB);
  await projects.createOrganization(agency);
  await projects.setMember({ ...agency, member: developer.account, role: "member" });
  await projects.createOrganization({ account: "jo", organization: client.organization });
  await projects.setMember({
    account: "jo",
    organization: client.organization,
    member: client.account,
    role: "member",
  });
  await projects.createOrganization(other);
  await projects.create({ ...developer, project, source: "source/hill", drafts: "drafts/winter" });
});

afterEach(() => vi.useRealTimers());

it("keeps ownership and source private while a recipient reviews a transfer", async () => {
  const { token } = await transfers.offer(offer);
  const recipient = { token, ...client };
  const summary = await transfers.inspect(recipient);
  expect(summary).toEqual({
    project,
    organization: "agency",
    sender: "kim",
    revision: 1,
    expiresAt,
    hasSource: true,
    hasDrafts: true,
  });
  await expect(transfers.inspect(recipient)).resolves.toEqual(summary);
  await expect(
    projects.authorize({ actor: developer, project, scope: "transfer" }),
  ).resolves.toMatchObject({
    project: { organization: "agency", revision: 1 },
  });
  await expect(
    projects.authorize({ actor: client, project, scope: "source.read" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(projects.pendingCleanup()).resolves.toEqual([]);
});

it("cancels and replaces links without letting a stale cancellation invalidate the next offer", async () => {
  const previous = await transfers.offer(offer);
  const current = await transfers.offer(offer);
  await expect(transfers.accept({ token: previous.token, ...client })).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    transfers.cancel({ actor: developer, project, id: previous.id }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(transfers.inspect({ token: current.token, ...client })).resolves.toMatchObject({
    project,
  });
  await transfers.cancel({ actor: developer, project, id: current.id });
  await expect(transfers.accept({ token: current.token, ...client })).rejects.toMatchObject({
    status: 409,
  });
});

it("consumes an accepted link exactly once when two recipients race", async () => {
  const { token } = await transfers.offer(offer);
  const results = await Promise.allSettled([
    transfers.accept({ token, ...client }),
    transfers.accept({ token, ...other }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const winner = results.find((result) => result.status === "fulfilled");
  assert(winner);
  expect(winner.value).toMatchObject({
    project,
    source: "source/hill",
    drafts: "drafts/winter",
    revision: 2,
    published: false,
  });
  expect([...(await projects.list("mo")), ...(await projects.list("fay"))]).toMatchObject([
    { project, role: "admin", organization: winner.value.organization },
  ]);
  await expect(transfers.accept({ token, ...client })).rejects.toMatchObject({ status: 409 });
  await expect(projects.pendingCleanup()).resolves.toMatchObject([
    {
      project,
      revision: 1,
      organization: "agency",
      reason: "transfer",
      source: null,
      drafts: null,
    },
  ]);
});

it("revokes previous grants and queued credentials and retires the old deployment environment", async () => {
  const preview = await createPreviews(env.DB).start({ ...offer, hostname: "agency.example" });
  const { revision } = await projects.grant({
    ...developer,
    project,
    member: "outside",
    role: "publisher",
    revision: preview.revision,
  });
  const { credential } = await projects.issueCredential({
    account: "outside",
    project,
    scopes: ["publish"],
    expiresAt,
  });
  const { token } = await transfers.offer({ ...offer, revision });
  const saved = await transfers.accept({ token, ...client });
  expect(saved).toEqual({ ...preview, preview: null, organization: "walkers", revision: 4 });
  for (const actor of [developer, agency, { account: "outside" }]) {
    await expect(
      projects.authorize({ actor, project, scope: "source.read" }),
    ).rejects.toMatchObject({ status: 403 });
  }
  await expect(
    projects.markPublished({ actor: { credential }, project, revision }),
  ).rejects.toMatchObject({ status: 403 });
  await projects.grant({
    ...client,
    project,
    revision: saved.revision,
    member: "outside",
    role: "publisher",
  });
  await expect(
    projects.authorize({ actor: { credential }, project, scope: "publish" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(projects.pendingCleanup()).resolves.toMatchObject([
    {
      reason: "transfer",
      organization: "agency",
      preview: preview.preview,
      source: null,
      drafts: null,
    },
  ]);
});

it("keeps the developer only by consent and grants only source and preview permissions", async () => {
  const { token } = await transfers.offer(offer);
  await transfers.accept({ token, ...client, keepDeveloper: true });
  await expect(
    projects.authorize({ actor: developer, project, scope: "source.read" }),
  ).resolves.toMatchObject({
    role: "builder",
    scopes: ["source.read", "source.write", "preview"],
  });
  for (const scope of ["publish", "transfer", "manage", "staff"] as const) {
    await expect(projects.authorize({ actor: developer, project, scope })).rejects.toMatchObject({
      status: 403,
    });
  }
  await expect(
    projects.authorize({ actor: agency, project, scope: "preview" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    projects.create({ ...developer, project: "private", organization: client.organization }),
  ).rejects.toMatchObject({ status: 403 });
});

it("invalidates the reviewed revision even when source changes back to the same reference", async () => {
  const { token } = await transfers.offer(offer);
  const edited = await projects.update({ ...offer, source: "source/bay" });
  await projects.update({ ...offer, revision: edited.revision, source: "source/hill" });
  await expect(transfers.accept({ token, ...client })).rejects.toMatchObject({ status: 409 });
  await expect(projects.pendingCleanup()).resolves.toEqual([]);
  await expect(
    projects.authorize({ actor: developer, project, scope: "source.read" }),
  ).resolves.toMatchObject({ project: { organization: "agency", revision: 3 } });
});

it("refuses to transfer published projects, including offers made before publication", async () => {
  const { token } = await transfers.offer(offer);
  const { revision } = await projects.markPublished(offer);
  await expect(transfers.accept({ token, ...client })).rejects.toMatchObject({ status: 409 });
  await expect(transfers.offer({ ...offer, revision })).rejects.toMatchObject({ status: 409 });
  await expect(
    projects.authorize({ actor: developer, project, scope: "source.read" }),
  ).resolves.toMatchObject({ project: { organization: "agency", published: true } });
});

it("rejects a transfer at the expiry deadline", async () => {
  const { token } = await transfers.offer(offer);
  vi.setSystemTime(expiresAt);
  await expect(transfers.inspect({ token, ...client })).rejects.toMatchObject({ status: 409 });
  await expect(transfers.accept({ token, ...client })).rejects.toMatchObject({ status: 409 });
  await expect(transfers.offer(offer)).rejects.toMatchObject({ status: 400 });
});

it("checks the destination membership again at acceptance", async () => {
  const { token } = await transfers.offer(offer);
  await transfers.inspect({ token, ...client });
  await projects.setMember({
    account: "jo",
    organization: client.organization,
    member: client.account,
    role: null,
  });
  await expect(transfers.accept({ token, ...client })).rejects.toMatchObject({ status: 403 });
  await expect(transfers.accept({ token, ...developer })).rejects.toMatchObject({ status: 409 });
  await expect(projects.list("kim")).resolves.toMatchObject([{ project, organization: "agency" }]);
});

it("withdraws an offer when its sender leaves the organization", async () => {
  const { token } = await transfers.offer(offer);
  await projects.setMember({ ...agency, member: developer.account, role: null });
  await projects.setMember({ ...agency, member: developer.account, role: "admin" });
  await expect(transfers.accept({ token, ...client })).rejects.toMatchObject({ status: 409 });
  await expect(projects.list("lee")).resolves.toMatchObject([{ project, organization: "agency" }]);
});

it("requires a separate transfer scope and invalidates a link when its credential is revoked", async () => {
  const limited = await projects.issueCredential({
    ...developer,
    project,
    scopes: ["publish", "preview"],
    expiresAt,
  });
  await expect(
    transfers.offer({ ...offer, actor: { credential: limited.credential } }),
  ).rejects.toMatchObject({ status: 403 });
  const { credential, id } = await projects.issueCredential({
    ...developer,
    project,
    scopes: ["transfer"],
    expiresAt,
  });
  const { token } = await transfers.offer({ ...offer, actor: { credential } });
  await projects.revokeCredential({ ...developer, project, id });
  await expect(transfers.accept({ token, ...client })).rejects.toMatchObject({ status: 409 });
});

it("never lets a transfer outlive its issuing credential", async () => {
  const deadline = Date.UTC(2027, 0, 1, 13);
  const { credential } = await projects.issueCredential({
    ...developer,
    project,
    scopes: ["transfer"],
    expiresAt: deadline,
  });
  const issued = await transfers.offer({ ...offer, actor: { credential } });
  expect(issued.expiresAt).toBe(deadline);
  vi.setSystemTime(deadline);
  await expect(transfers.accept({ ...client, token: issued.token })).rejects.toMatchObject({
    status: 409,
  });
});

it("allows either the former owner's publication or a transfer, never both", async () => {
  const { token } = await transfers.offer(offer);
  const [accept, publish] = await Promise.allSettled([
    transfers.accept({ ...client, token, keepDeveloper: true }),
    projects.markPublished(offer),
  ]);
  expect([accept, publish].filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const state = await projects.authorize({ actor: developer, project, scope: "source.read" });
  expect(state.project).toMatchObject(
    accept.status === "fulfilled"
      ? { organization: "walkers", published: false, revision: 2 }
      : { organization: "agency", published: true, revision: 2 },
  );
  await expect(transfers.accept({ ...other, token })).rejects.toMatchObject({ status: 409 });
});

it("invalidates a transfer when an organization removes another project grantee", async () => {
  const { revision } = await projects.grant({
    ...developer,
    project,
    revision: 1,
    member: "editor",
    role: "staff",
  });
  const { token } = await transfers.offer({ ...offer, revision });
  await projects.setMember({ ...agency, member: "editor", role: null });
  await expect(transfers.accept({ token, ...client })).rejects.toMatchObject({ status: 409 });
  await expect(
    projects.authorize({ actor: developer, project, scope: "manage" }),
  ).resolves.toMatchObject({ project: { revision: 3, organization: "agency" } });
});
