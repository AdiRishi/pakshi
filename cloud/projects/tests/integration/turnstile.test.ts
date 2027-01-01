import { expect, it } from "vitest";

import { scriptOf } from "../fake-cloud.ts";
import { buildOf, foundBy, openWalks } from "../project.ts";

it("shares only the host widget and admits custom domains after proof", async () => {
  const one = await openWalks();
  const { account, cloud, project } = one;
  const two = await openWalks(account, "songs-id", "songs");
  for (const site of [one, two]) {
    foundBy(await site.deploy(buildOf("page", { turnstile: true })));
    expect(site.boundTo("PAKSHI_TURNSTILE")).toMatchObject({
      entrypoint: "HostedTurnstile",
      service: "try-engine",
      props: { projectId: site.project.id, name: site.project.name },
    });
    for (const namespace of ["sites", "site-candidates"]) {
      const script = account.scripts.get(scriptOf.site(namespace, site.project.name));
      expect(script?.bindings.some((binding) => binding.name === "PAKSHI_TURNSTILE")).toBe(false);
    }
  }
  const domains = () => [...account.widgets.values()].map((widget) => widget.domains);
  expect(domains()).toEqual([["sites.example"]]);
  const hostname = "www.walks.example";
  expect(await cloud.setDomain(project, { hostname, proof: "missing" })).toMatchObject({
    state: "unproven",
  });
  expect(domains()).toEqual([["sites.example"]]);
  foundBy(await one.connect(hostname));
  foundBy(await two.connect("www.songs.example"));
  expect(domains()).toEqual([["sites.example"]]);
  expect(account.directory.has("domain:" + hostname)).toBe(false);
  for (const entry of account.hostnames.values()) entry.status = "active";
  foundBy(await one.connect(hostname));
  foundBy(await two.connect("www.songs.example"));
  expect(account.directory.get("domain:" + hostname)).toBe("walks");
  expect(domains()).toEqual([["sites.example"], ["www.songs.example", hostname]]);
  foundBy(await cloud.removeDomain(project, hostname));
  expect(domains()).toEqual([["sites.example"], ["www.songs.example"]]);
});
