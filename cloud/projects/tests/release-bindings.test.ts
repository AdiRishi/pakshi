import { versionHeaderName } from "@repo/definition/hosting";
import { expect, it } from "vitest";

import { buildOf, openWalks } from "./project.ts";

type Walks = Awaited<ReturnType<typeof openWalks>>;

const domain = "www.walks.example";

function failReadiness(walks: Walks) {
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (
      request.url.endsWith("/deploy/status") &&
      request.headers.has(versionHeaderName) &&
      walks.boundTo("SITE_ADDRESS")?.text === "https://www.walks.example"
    )
      return new Response("Unavailable", { status: 503 });
    return walks.account.fetch(request);
  });
  return cloud.converge(walks.project, walks.record);
}

it("restores the working address and Runtime when a new main domain fails readiness", async () => {
  const walks = await openWalks();
  const original = await walks.wantBuild(buildOf("walks"));
  expect(await walks.converge()).toMatchObject({ status: "done", release: 1 });
  const version = walks.boundTo("VERSION")?.json?.id;
  expect(version).toBeTruthy();

  await walks.connect(domain);
  walks.wantDomain(domain);
  expect(await failReadiness(walks)).toMatchObject({ status: "later", isTried: true });

  const expectOriginal = () => {
    expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://walks.sites.example");
    expect(walks.boundTo("VERSION")?.json?.id).toBe(version);
  };
  expectOriginal();
  walks.want(original);
  expect(await walks.converge()).toMatchObject({ status: "done", release: 1 });
  expect(await walks.page()).toMatchObject({ page: "walks", release: 1 });
  expectOriginal();
});

it("keeps the prior domain, placement and modules with the current secret until retry succeeds", async () => {
  const walks = await openWalks();
  const setKey = (value: string) =>
    walks.cloud.setSecret(walks.project, { name: "CRM_KEY", value, reader: "runtime" });
  await setKey("first");
  await walks.deploy(buildOf("walks", {}, { added: "route planner" }));
  await walks.connect("old.walks.example");
  walks.wantDomain("old.walks.example");
  expect(await walks.converge()).toMatchObject({ status: "done", release: 2 });
  const version = walks.boundTo("VERSION")?.json?.id;
  await setKey("second");

  await walks.connect(domain);
  const build = buildOf("trails", { search: { articles: ["title"] } }, { added: "guide" });
  const candidate = await walks.wantBuild(build, "second");
  walks.want({ ...candidate, domain, visitors: "asia" });
  expect(await failReadiness(walks)).toMatchObject({ status: "later", isTried: true });
  expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://old.walks.example");
  expect(walks.boundTo("LOCATION_HINT")?.text).toBe("oc");
  expect(walks.boundTo("VECTORS")).toBeUndefined();
  expect(walks.boundTo("VERSION")?.json?.id).toBe(version);
  expect(walks.boundTo("CRM_KEY")?.text).toBe("second");
  expect(walks.addedModules()).toBe("route planner");

  expect(await walks.converge()).toMatchObject({ status: "done", release: 3 });
  expect(await walks.page()).toMatchObject({ page: "trails", release: 3 });
  expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://www.walks.example");
  expect(walks.boundTo("LOCATION_HINT")?.text).toBe("apac-se");
  expect(walks.boundTo("VECTORS")?.index_name).toBe("try-walks-id-search-1");
  expect(walks.addedModules()).toBe("guide");
});
