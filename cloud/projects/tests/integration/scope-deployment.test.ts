import { expect, it } from "vitest";

import { buildOf, openWalks } from "../project.ts";

const scoped = {
  collections: {
    branches: { made: "records", fields: { name: { kind: "text" } } },
    walks: {
      made: "records",
      fields: { branch: { kind: "reference", to: "branches" } },
      staffScope: "branch",
    },
  },
} as const;

const refused = { status: "refused", reason: expect.stringContaining("staffScope") };

it("refuses a scoped build before installing an incapable Runtime", async () => {
  const walks = await openWalks();
  expect(await walks.deploy(buildOf("protected", scoped))).toMatchObject(refused);
  expect(walks.boundTo("VERSION")).toBeUndefined();
});

it("keeps the protected release online when an older build requests an incapable Runtime", async () => {
  const walks = await openWalks();
  await walks.cloudWith(walks.account.fetch, "capable").listRuntimes();
  const old = buildOf("old");
  const earlier = await walks.wantBuild(old);
  await walks.converge();
  await walks.deploy(buildOf("ready"), "capable");
  expect(await walks.deploy(buildOf("protected", scoped), "capable")).toMatchObject({
    status: "done",
  });
  const worker = walks.boundTo("VERSION");
  expect(
    await walks.cloud.planDeployment(walks.project, old.manifest, earlier.runtime),
  ).toMatchObject(refused);
  walks.want(earlier);
  const result = await walks.converge();
  expect(result).toMatchObject(refused);
  expect(result).not.toHaveProperty("isTried");
  expect(walks.boundTo("VERSION")).toEqual(worker);
  expect(await walks.page()).toMatchObject({ page: "protected", release: 3 });
  expect(walks.activated()).toBe(3);
});

it("keeps visitors on the current build when a rollback loses its new release pin", async () => {
  const walks = await openWalks();
  await walks.cloudWith(walks.account.fetch, "capable").listRuntimes();
  const first = await walks.wantBuild(buildOf("first", scoped), "capable");
  await walks.converge();
  await walks.deploy(buildOf("second", scoped), "capable");
  walks.wantAgain(first.build);
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    const response = await walks.account.fetch(request);
    if (request.url.endsWith("/deploy/prepare")) {
      const [database] = walks.account.databases.values();
      database?.versionsOf.delete(3);
    }
    return response;
  });
  expect(await cloud.converge(walks.project, walks.record)).toMatchObject(refused);
  expect(await walks.page()).toMatchObject({ page: "second", release: 2 });
  expect(walks.activated()).toBe(2);
  expect(await walks.converge()).toMatchObject({ status: "done", release: 4 });
  expect(await walks.page()).toMatchObject({ page: "first", release: 4 });
});

it("treats a stored Runtime without a capability declaration as incapable", async () => {
  const walks = await openWalks();
  const version = await walks.cloudWith(walks.account.fetch, "capable").previewRuntime();
  const key = `runtimes/${version}.json`;
  const about: unknown = JSON.parse(new TextDecoder().decode(walks.account.objects.get(key)));
  if (!about || typeof about !== "object") throw new Error("Missing Runtime metadata");
  walks.account.putObject(
    key,
    Buffer.from(JSON.stringify({ ...about, enforcesStaffScope: undefined })),
  );
  expect(await walks.deploy(buildOf("protected", scoped), "capable")).toMatchObject(refused);
  expect(walks.boundTo("VERSION")).toBeUndefined();
  expect(await walks.deploy(buildOf("ordinary"), "capable")).toMatchObject({ status: "done" });

  const busy = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/deploy/status") && !request.headers.has("Pakshi-Version"))
      return new Response("broken", { status: 500 });
    return walks.account.fetch(request);
  });
  await walks.wantBuild(buildOf("downgrade"), "second");
  expect(await busy.converge(walks.project, walks.record)).toMatchObject(refused);
  expect(await walks.page()).toMatchObject({ page: "ordinary", release: 1 });
});

it("restores the ordinary Worker when live status and replacement readiness fail", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("original"));
  const before = walks.boundTo("VERSION");
  await walks.wantBuild(buildOf("new"), "second");
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (
      request.url.endsWith("/deploy/status") &&
      (!request.headers.has("Pakshi-Version") ||
        walks.boundTo("VERSION")?.json?.id !== before?.json?.id)
    )
      return new Response("busy", { status: 503 });
    return walks.account.fetch(request);
  });
  expect(await cloud.converge(walks.project, walks.record)).toMatchObject({ status: "later" });
  expect(walks.boundTo("VERSION")).toEqual(before);
  expect(await walks.page()).toMatchObject({ page: "original" });
});

it("keeps the original Worker until a capable Runtime serves the unscoped build", async () => {
  const walks = await openWalks();
  const version = await walks.cloudWith(walks.account.fetch, "capable").previewRuntime();
  const current = buildOf("ordinary");
  const next = buildOf("protected", scoped);
  await walks.deploy(current);
  const worker = walks.boundTo("VERSION");
  const steps = {
    status: "refused",
    reason: expect.stringMatching(/current unscoped definition.*then deploy.*staffScope/iu),
  };
  expect(await walks.cloud.planDeployment(walks.project, next.manifest, version)).toMatchObject(
    steps,
  );
  expect(await walks.deploy(next, "capable")).toMatchObject(steps);
  expect(walks.boundTo("VERSION")).toEqual(worker);
  expect(walks.activated()).toBe(1);
  expect(await walks.deploy(current, "capable")).toMatchObject({ status: "done", release: 2 });
  expect(await walks.deploy(next, "capable")).toMatchObject({ status: "done", release: 3 });
});
