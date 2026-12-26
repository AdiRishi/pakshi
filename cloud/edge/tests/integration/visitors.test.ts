import { env } from "cloudflare:workers";
import { expect, it, onTestFinished, vi } from "vitest";

import { visit } from "../../src/visitors.ts";
import { fakeNamespace } from "../namespace.ts";

const says = (text: string) => ({ walks: () => new Response(text) });

const edge = {
  ...env,
  SITES_DOMAIN: "sites.example",
  STUDIO_DOMAIN: "studio.example",
  SITES: fakeNamespace(says("site")),
  PREVIEWS: fakeNamespace({}),
  RUNTIMES: fakeNamespace(says("Studio")),
};
const open = async (url: string, init?: RequestInit) =>
  (await visit(new Request<unknown, {}>(url, init), edge)).text();
const nothing = "There is no site at this address.";

it("finds the Worker for an address", async () => {
  await env.DIRECTORY.put("domain:www.walks.example", "walks");
  expect(await open("https://walks.sites.example/")).toBe("site");
  expect(await open("https://www.walks.example/")).toBe("site");
  expect(await open("https://walks.studio.example/")).toBe("Studio");
  expect(edge.RUNTIMES.asked.at(-1)?.door).toBe("none");
});

it("uses the last domain lookup for half a minute, then sees a move or removal", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const key = "domain:park.example";
  const sites = {
    ...edge,
    SITES: fakeNamespace({ ...says("site"), birds: () => new Response("birds") }),
  };
  const park = async () =>
    (await visit(new Request<unknown, {}>("https://park.example"), sites)).text();
  await env.DIRECTORY.put(key, "walks");
  expect(await park()).toBe("site");
  await env.DIRECTORY.put(key, "birds");
  vi.advanceTimersByTime(29_999);
  expect(await park()).toBe("site");
  vi.advanceTimersByTime(1);
  expect(await park()).toBe("birds");
  await env.DIRECTORY.delete(key);
  vi.advanceTimersByTime(30_000);
  expect(await park()).toBe(nothing);
});

it("answers for a site that stops, without a failure of its own", async () => {
  const stops = () => {
    throw new Error("It is broken.");
  };
  const answer = await visit(new Request<unknown, {}>("https://walks.sites.example/"), {
    ...edge,
    SITES: fakeNamespace({ walks: stops }),
  });
  expect(answer.status).toBe(500);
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

it("passes on a payment provider's notice as it came, at both addresses", async () => {
  await env.DIRECTORY.put("domain:www.walks.example", "walks");
  const echo = async (request: Request) =>
    new Response(`${request.headers.get("Stripe-Signature")} ${await request.text()}`);
  const SITES = fakeNamespace({ walks: echo });
  // A provider signs the bytes, so its spaces and its accents have to stay.
  const body = '{ "id":"evt_1",\n  "name": "Zoë" }\n';
  for (const host of ["walks.sites.example", "www.walks.example"]) {
    const notice = new Request<unknown, {}>(`https://${host}/pakshi/webhooks/stripe`, {
      method: "POST",
      headers: { "Stripe-Signature": "t=1,v1=2" },
      body,
    });
    const answer = await visit(notice, { ...edge, SITES });
    expect(await answer.text()).toBe(`t=1,v1=2 ${body}`);
  }
});

it("names the visitor's country itself, whatever the visitor says", async () => {
  const SITES = fakeNamespace({
    walks: ({ headers }) => new Response(headers.get("CF-IPCountry")),
  });
  const country = async (cf?: { readonly country: string }) => {
    const request = new Request("https://walks.sites.example/", {
      headers: { "CF-IPCountry": "XX" },
      ...(cf && { cf }),
    });
    return (await visit(request, { ...edge, SITES })).text();
  };
  expect(await country({ country: "MU" })).toBe("MU");
  expect(await country()).toBe("");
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
