import { createProjects, initializeProjects } from "@repo/projects";
import { env } from "cloudflare:workers";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { createPreviews } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const project = "weekend-walks";
const organization = "walkers";
const actor = { account: "kim" };
const destination = { ...actor, organization };
const hostname = "visit.walks.example";
const start = { project, hostname, source: "source/bay", drafts: "drafts/first" };
const projects = createProjects(env.DB);
const previews = createPreviews(env.DB);
const monday = Date.UTC(2027, 0, 4, 12);
const followingMonday = Date.UTC(2027, 0, 11, 12);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: monday });
  await initializeProjects(env.DB);
  const owner = { account: "jo", organization };
  await projects.createOrganization(owner);
  await projects.setMember({ ...owner, member: actor.account, role: "member" });
});

afterEach(() => vi.useRealTimers());

async function studio() {
  const created = await previews.createAnonymous(start);
  const { session } = await previews.redeem({ project, invitation: created.invitation });
  return { ...created, session };
}

it("separates the visitor hostname, author access, invitation and Studio session", async () => {
  const { project: saved, author, invitation, session } = await studio();
  expect(saved).toEqual({
    project,
    organization: null,
    published: false,
    revision: 1,
    source: "source/bay",
    drafts: "drafts/first",
    preview: { id: expect.any(String), hostname, expiresAt: followingMonday },
  });
  for (const credential of [hostname, invitation, session]) {
    await expect(
      projects.authorize({ project, actor: { credential }, scope: "preview" }),
    ).rejects.toMatchObject({ status: 403 });
  }
  await expect(
    projects.authorize({ project, actor: { credential: author }, scope: "preview" }),
  ).resolves.toMatchObject({ account: null, role: "author", project: saved });
  await expect(
    projects.authorize({ project, actor: { credential: author }, scope: "publish" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(previews.authorizeStudio({ project, session: author })).rejects.toMatchObject({
    status: 403,
  });
  await expect(previews.redeem({ project, invitation: author })).rejects.toMatchObject({
    status: 403,
  });
  await expect(previews.authorizeStudio({ project, session })).resolves.toEqual(saved);
});

it("only admits one Studio session and invalidates both old sessions and outstanding invitations on replacement", async () => {
  const { invitation, author } = await previews.createAnonymous(start);
  const results = await Promise.allSettled([
    previews.redeem({ project, invitation }),
    previews.redeem({ project, invitation }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const winner = results.find((result) => result.status === "fulfilled");
  assert(winner);
  const { session } = winner.value;
  const first = await previews.replaceInvitation({ project, author });
  await expect(previews.authorizeStudio({ project, session })).rejects.toMatchObject({
    status: 403,
  });
  const second = await previews.replaceInvitation({ project, author });
  await expect(previews.redeem({ project, ...first })).rejects.toMatchObject({ status: 403 });
  await expect(previews.redeem({ project, ...second })).resolves.toMatchObject({
    expiresAt: followingMonday,
  });
});

it("preserves the preview address, deadline and Studio edits across updates", async () => {
  const { author, session, project: original } = await studio();
  const edited = await previews.saveDrafts({
    project,
    session,
    revision: 1,
    drafts: "drafts/second",
  });
  vi.setSystemTime(followingMonday - 100);
  const update = {
    actor: { credential: author },
    project,
    revision: 1,
    source: "source/hill",
    drafts: "drafts/first",
  };
  await expect(previews.renew(update)).rejects.toMatchObject({ status: 409 });
  await expect(previews.renew({ ...update, revision: edited.revision })).rejects.toMatchObject({
    status: 409,
  });
  await expect(previews.authorizeStudio({ project, session })).resolves.toEqual(edited);
  const current = await previews.renew({
    ...update,
    revision: edited.revision,
    drafts: "drafts/second",
  });
  expect(current).toEqual({
    ...original,
    revision: 3,
    source: "source/hill",
    drafts: "drafts/second",
  });
});

it("keeps the source and drafts on claim, revokes temporary access and lets the test environment expire", async () => {
  const { author, session, project: previous } = await studio();
  const claim = { ...destination, project, revision: 1, session };
  await expect(previews.claim({ ...claim, account: "stranger" })).rejects.toMatchObject({
    status: 403,
  });
  await expect(previews.claim({ ...claim, session: author })).rejects.toMatchObject({
    status: 409,
  });
  const saved = await previews.claim(claim);
  expect(saved).toEqual({ ...previous, organization, revision: 2 });
  await expect(previews.claim(claim)).rejects.toMatchObject({ status: 409 });
  await expect(previews.authorizeStudio({ project, session })).rejects.toMatchObject({
    status: 403,
  });
  await expect(previews.replaceInvitation({ project, author })).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    projects.authorize({ project, actor: { credential: author }, scope: "source.read" }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(projects.authorize({ project, actor, scope: "manage" })).resolves.toMatchObject({
    project: saved,
  });
  vi.setSystemTime(followingMonday);
  await expect(previews.expire()).resolves.toBe(1);
  await expect(projects.authorize({ project, actor, scope: "source.read" })).resolves.toMatchObject(
    {
      project: { ...saved, revision: 3, preview: null },
    },
  );
  await expect(projects.pendingCleanup()).resolves.toMatchObject([
    { reason: "claim", organization: null, preview: previous.preview, source: null, drafts: null },
    { reason: "expire", organization, preview: previous.preview, source: null, drafts: null },
  ]);
});

it("rejects access on the deadline and queues unclaimed artifacts once even with competing expiry runs", async () => {
  const { session, author, project: previous } = await studio();
  vi.setSystemTime(followingMonday);
  await expect(previews.authorizeStudio({ project, session })).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    projects.authorize({ project, actor: { credential: author }, scope: "preview" }),
  ).rejects.toMatchObject({ status: 403 });
  const [claim, ...expiry] = await Promise.allSettled([
    previews.claim({ ...destination, project, session, revision: 1 }),
    previews.expire(),
    previews.expire(),
  ]);
  expect(claim.status).toBe("rejected");
  expect(expiry).toEqual(
    expect.arrayContaining([
      { status: "fulfilled", value: 1 },
      { status: "fulfilled", value: 0 },
    ]),
  );
  await expect(projects.list(actor.account)).resolves.toEqual([]);
  const jobs = await projects.pendingCleanup();
  expect(jobs).toMatchObject([
    {
      reason: "expire",
      organization: null,
      project,
      source: "source/bay",
      drafts: "drafts/first",
      preview: previous.preview,
    },
  ]);
  const [job] = jobs;
  assert(job);
  await projects.completeCleanup(job.id);
  await projects.completeCleanup(job.id);
  await expect(projects.pendingCleanup()).resolves.toEqual([]);
});

it("commits either the claim or the stop without deleting a saved project's artifacts", async () => {
  const { author, session } = await studio();
  const results = await Promise.allSettled([
    previews.claim({ ...destination, project, session, revision: 1 }),
    previews.stop({ project, revision: 1, actor: { credential: author } }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const claimed = results[0].status === "fulfilled";
  const jobs = await projects.pendingCleanup();
  expect(jobs).toMatchObject([
    claimed
      ? { reason: "claim", source: null, drafts: null }
      : { reason: "stop", source: "source/bay", drafts: "drafts/first" },
  ]);
  const saved = await projects.authorize({ project, actor, scope: "source.read" }).then(
    (result) => result.project,
    (error: Error) => error,
  );
  expect(saved).toMatchObject(
    claimed ? { source: "source/bay", drafts: "drafts/first", organization } : { status: 403 },
  );
});

it("never turns an existing project into an anonymous copy or exposes a duplicate hostname", async () => {
  const saved = await projects.create({ ...destination, project });
  await expect(previews.createAnonymous(start)).rejects.toMatchObject({ status: 409 });
  await expect(
    previews.start({ project, actor: { account: "stranger" }, revision: 1, hostname }),
  ).rejects.toMatchObject({ status: 403 });
  await previews.start({ project, actor, revision: saved.revision, hostname });
  await expect(
    previews.createAnonymous({ ...start, project: "different", hostname: hostname.toUpperCase() }),
  ).rejects.toMatchObject({ status: 409 });
});

it("revokes only the requested preview generation and leaves the named project intact", async () => {
  const saved = await projects.create({ ...destination, project, source: "source/a" });
  const first = await previews.start({ project, actor, revision: saved.revision, hostname });
  assert(first.preview);
  const old = { project, previewId: first.preview.id };
  await expect(previews.revoke(old)).resolves.toBe(true);
  const [job] = await projects.pendingCleanup();
  assert(job);
  await projects.completeCleanup(job.id);
  const second = await previews.start({ project, actor, revision: 3, hostname });
  expect(second.preview?.id).not.toBe(first.preview.id);
  await expect(previews.revoke(old)).resolves.toBe(false);
  await expect(projects.authorize({ actor, project, scope: "preview" })).resolves.toMatchObject({
    project: second,
  });
  await expect(projects.pendingCleanup()).resolves.toEqual([]);
});

it("saves the latest Studio edit when two organizations race to keep the same preview", async () => {
  const other = { account: "mo", organization: "hikers" };
  await projects.createOrganization(other);
  const { session } = await studio();
  const { revision } = await previews.saveDrafts({
    project,
    session,
    revision: 1,
    drafts: "drafts/latest",
  });
  await expect(
    previews.claim({ project, session, revision: 1, ...destination }),
  ).rejects.toMatchObject({ status: 409 });
  const results = await Promise.allSettled([
    previews.claim({ ...destination, project, session, revision }),
    previews.claim({ ...other, project, session, revision }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const winner = results.find((result) => result.status === "fulfilled");
  assert(winner);
  expect(winner.value).toMatchObject({
    source: "source/bay",
    drafts: "drafts/latest",
    published: false,
  });
  expect([...(await projects.list("mo")), ...(await projects.list("kim"))]).toMatchObject([
    { project, organization: winner.value.organization, role: "admin" },
  ]);
  await expect(projects.pendingCleanup()).resolves.toMatchObject([
    { reason: "claim", source: null, drafts: null },
  ]);
});

it("keeps named project drafts on expiry and isolates other active previews", async () => {
  await projects.create({ ...destination, project, source: "source/bay" });
  const first = await previews.start({
    project,
    actor,
    hostname,
    revision: 1,
    expiresAt: monday + 60_000,
  });
  const other = await previews.createAnonymous({
    ...start,
    project: "other",
    hostname: "other.walks.example",
  });
  const edited = await previews.saveDrafts({
    project,
    actor,
    revision: first.revision,
    drafts: "drafts/latest",
  });
  vi.setSystemTime(monday + 60_000);
  await expect(previews.expire()).resolves.toBe(1);
  await expect(projects.authorize({ actor, project, scope: "source.read" })).resolves.toMatchObject(
    {
      project: { ...edited, preview: null, revision: 4 },
    },
  );
  await expect(projects.pendingCleanup()).resolves.toMatchObject([
    { reason: "expire", project, source: null, drafts: null, preview: first.preview },
  ]);
  await expect(
    previews.redeem({ project: "other", invitation: other.invitation }),
  ).resolves.toMatchObject({ expiresAt: followingMonday });
});

it("lets a preview credential refresh only the existing source and reports the missing permission", async () => {
  await projects.create({ ...destination, project, source: "source/one" });
  const { revision } = await previews.start({ project, actor, hostname, revision: 1 });
  const { credential } = await projects.issueCredential({
    ...actor,
    project,
    scopes: ["preview"],
    expiresAt: followingMonday + 60_000,
  });
  const request = { project, revision, actor: { credential }, drafts: null };
  await expect(previews.renew({ ...request, source: "source/two" })).rejects.toMatchObject({
    status: 403,
    message: expect.stringContaining("source.write"),
  });
  const current = await previews.renew({ ...request, source: "source/one" });
  expect(current.source).toBe("source/one");
  vi.setSystemTime(followingMonday);
  await expect(
    previews.renew({ ...request, revision: current.revision, source: "source/one" }),
  ).rejects.toMatchObject({ status: 410 });
});
