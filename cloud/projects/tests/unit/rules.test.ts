import { expect, it } from "vitest";

import { openEngine } from "../../src/index.ts";
import { bindingsOver } from "../bindings.ts";
import { installation } from "../installation.ts";
import { buildOf } from "../project.ts";

const unavailable = async (): Promise<never> => {
  throw new Error("No cloud account is connected.");
};
const rules = () =>
  openEngine({
    installation,
    account: "local",
    token: "local",
    fetch: unavailable,
    runtime: unavailable,
    ...bindingsOver(unavailable),
  });
const project = { name: "walks", id: "walks-id" };

it.each([
  "walks.sites.example",
  "sites.example",
  "walks--studio.sites.example",
  "pakshi.sites.example",
  "https://walks.example",
  "x",
])("rejects %s as a custom domain", async (hostname) => {
  expect(await rules().domainRecords(project, { hostname, proof: "of-walks" })).toMatchObject({
    status: "refused",
  });
});

it("rejects a compatibility flag the platform cannot run", async () => {
  const { manifest } = buildOf("one", {}, { flags: ["nodejs_compat", "unsafe_eval"] });
  expect(await rules().offerBuild(project, manifest, [])).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("unsafe_eval"),
  });
});

it("counts server modules toward the 1,000 file limit", async () => {
  const { manifest } = buildOf("one", {}, { scripts: 1000 });
  expect(await rules().offerBuild(project, manifest, [])).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("1001"),
  });
});

it("rejects 27 MB of server code even when each file fits", async () => {
  const { manifest } = buildOf("one");
  const [main] = manifest.modules;
  if (!main) throw new Error("No server code in the build.");
  const modules = ["index.js", "search.js", "catalog.js"].map((name) => ({
    ...main,
    name,
    size: 9_000_000,
  }));
  expect(await rules().offerBuild(project, { ...manifest, modules }, [])).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("20 MB"),
  });
});
