import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { visit } from "../../src/visitors.ts";
import { fakeNamespace } from "../namespace.ts";

const says = (text: string) => ({ walks: () => new Response(text) });

const edge = {
  ...env,
  SITES_DOMAIN: "sites.example",
  STUDIO_DOMAIN: "studio.example",
  SITES: fakeNamespace(says("site")),
  RUNTIMES: fakeNamespace(says("Studio")),
  RUNTIME_CANDIDATES: fakeNamespace(says("new Runtime")),
};
const open = async (url: string, init?: RequestInit) =>
  (await visit(new Request(url, init), edge)).text();
const nothing = "There is no site at this address.";

it("finds the Worker for an address", async () => {
  await env.DIRECTORY.put("domain:www.walks.example", "walks");
  expect(await open("https://walks.sites.example/")).toBe("site");
  expect(await open("https://www.walks.example/")).toBe("site");
  expect(await open("https://walks.studio.example/")).toBe("Studio");
  expect(edge.RUNTIMES.asked.at(-1)?.door).toBe("none");

  const testing = { headers: { "Pakshi-Candidate": "1" } };
  expect(await open("https://walks.studio.example/deploy/status", testing)).toBe("new Runtime");
  expect(await open("https://walks.studio.example/", testing)).toBe("Studio");
});

it.each([
  "https://nobody.sites.example/",
  "https://a.walks.sites.example/",
  "https://walks--next.studio.example/",
  "https://sites.example/",
  "https://unknown.example/",
])("says that nothing is at %s", async (url) => {
  expect(await open(url)).toBe(nothing);
});

it("refuses a form from another project's page", async () => {
  const send = (site: string) =>
    open("https://walks.sites.example/book", {
      method: "POST",
      headers: { "Sec-Fetch-Site": site },
    });
  expect(await send("same-site")).toBe("Another site can't send this.");
  expect(await send("same-origin")).toBe("site");
  expect(
    await open("https://walks.sites.example/", { headers: { "Sec-Fetch-Site": "same-site" } }),
  ).toBe("site");
});
