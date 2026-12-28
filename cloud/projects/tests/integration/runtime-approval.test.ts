import { addedProtocol, studioPagesModule } from "@repo/definition/hosting";
import { expect, it } from "vitest";

import { buildOf, openWalks, sha256 } from "../project.ts";

const tools = `export default {protocol:${addedProtocol}, modules:[{id:"kiln-equipment",version:1}]};`;
const upgrade = tools.replace("version:1", "version:2");
const hours = studioPagesModule([
  ["hours", 'var pakshiPage = { label: "Hours", component: () => "Pickup ends at 5 pm." };'],
]);

it("allows a custom Studio page but requires approval for code outside its strings", async () => {
  const school = await openWalks();
  expect(await school.deploy(buildOf("school", {}, { added: hours }))).toMatchObject({
    status: "done",
  });
  expect(school.addedModules()).toBe(hours);

  const added = hours.replace('"hours"', 'String("hours")');
  expect(await school.deploy(buildOf("changed", {}, { added }))).toMatchObject({
    status: "refused",
    reason: expect.stringContaining(sha256(added)),
  });
  expect(await school.page()).toMatchObject({ page: "school", release: 1 });
  expect(school.addedModules()).toBe(hours);
});

it("refuses an unapproved first install and restore until the operator approves the file", async () => {
  const school = await openWalks();
  const first = await school.wantBuild(buildOf("equipment", {}, { added: tools }));
  const refusal = { status: "refused", reason: expect.stringContaining(sha256(tools)) };
  expect(await school.converge()).toMatchObject(refusal);
  school.want({ ...first, state: "restoring", backup: "school" });
  expect(await school.converge()).toMatchObject(refusal);
  expect(school.boundTo("VERSION")).toBeUndefined();

  school.approveRuntimeAdditions(sha256(tools));
  school.want(first);
  expect(await school.converge()).toMatchObject({ status: "done", release: 1 });
  expect(school.addedModules()).toBe(tools);
});

it("requires both files while an upgrade must keep the live Runtime", async () => {
  const school = await openWalks();
  school.approveRuntimeAdditions(sha256(tools));
  const original = await school.wantBuild(buildOf("equipment", {}, { added: tools }));
  expect(await school.converge()).toMatchObject({ status: "done" });
  const version = school.boundTo("VERSION")?.json?.id;

  await school.wantBuild(buildOf("new equipment", {}, { added: upgrade }), "second");
  expect(await school.converge()).toMatchObject({
    status: "refused",
    reason: expect.stringContaining(sha256(upgrade)),
  });
  school.approveRuntimeAdditions(sha256(upgrade));
  expect(await school.converge()).toMatchObject({
    status: "refused",
    reason: expect.stringContaining(sha256(tools)),
  });
  expect(school.boundTo("VERSION")?.json?.id).toBe(version);
  expect(await school.page()).toMatchObject({ page: "equipment", release: 1 });

  school.approveRuntimeAdditions(sha256(tools), sha256(upgrade));
  expect(await school.converge()).toMatchObject({ status: "done", release: 2 });
  school.approveRuntimeAdditions(sha256(upgrade));
  school.want(original);
  expect(await school.converge()).toMatchObject({ status: "refused" });
  expect(school.addedModules()).toBe(upgrade);
});

it("verifies the uploaded bytes even when the manifest names an approved file", async () => {
  const school = await openWalks();
  school.approveRuntimeAdditions(sha256(tools));
  const build = buildOf("equipment", {}, { added: tools });
  build.files.set(sha256(tools), Buffer.from(upgrade));
  expect(await school.deploy(build)).toMatchObject({ status: "refused" });
  expect(school.boundTo("VERSION")).toBeUndefined();
});

it("does not activate a pending release after its approval is withdrawn", async () => {
  const school = await openWalks();
  await school.deploy(buildOf("school"));
  school.approveRuntimeAdditions(sha256(tools));
  await school.wantBuild(buildOf("equipment", {}, { added: tools }));
  const interrupted = school.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/deploy/activate"))
      return Response.json({ refused: "Not ready" }, { status: 422 });
    return school.account.fetch(request);
  });
  expect(await interrupted.converge(school.project, school.record)).toMatchObject({
    status: "refused",
  });
  expect(await school.page()).toMatchObject({ page: "equipment", release: 2 });
  expect(school.activated()).toBe(1);

  school.approveRuntimeAdditions();
  expect(await school.deploy(buildOf("replacement"))).toMatchObject({ status: "refused" });
  expect(school.activated()).toBe(1);
});

it("leaves the live release alone if its Runtime file is missing", async () => {
  const school = await openWalks();
  school.approveRuntimeAdditions(sha256(tools));
  await school.deploy(buildOf("equipment", {}, { added: tools }));
  school.account.objects.delete(`projects/${school.project.id}/files/${sha256(tools)}`);
  expect(await school.deploy(buildOf("replacement"))).toMatchObject({ status: "refused" });
  expect(await school.page()).toMatchObject({ page: "equipment", release: 1 });
  expect(school.addedModules()).toBe(tools);
});

it("requires current approval when a new preview uses the same module as production", async () => {
  const school = await openWalks();
  school.approveRuntimeAdditions(sha256(tools));
  await school.deploy(buildOf("equipment", {}, { added: tools }));
  const { build } = await school.upload(buildOf("new page", {}, { added: tools }));
  const asked = { build, runtime: await school.cloud.previewRuntime(), until: new Date(600_000) };
  const record = { claim: async () => {}, note: async () => {} };
  school.approveRuntimeAdditions();
  expect(await school.cloud.putPreview(school.project, asked, record)).toMatchObject({
    status: "refused",
    reason: expect.stringContaining(sha256(tools)),
  });
  school.approveRuntimeAdditions(sha256(tools));
  expect(await school.cloud.putPreview(school.project, asked, record)).toMatchObject({
    status: "done",
  });
});
