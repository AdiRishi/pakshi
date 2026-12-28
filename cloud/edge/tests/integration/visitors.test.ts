import { env } from "cloudflare:workers";
import { expect, it, onTestFinished, vi } from "vitest";

import { visit } from "../../src/visitors.ts";
import { fakeNamespace } from "../namespace.ts";

const walks = () => new Response("site");

const edge = {
  ...env,
  SITES_DOMAIN: "sites.example",
  SITES: fakeNamespace({ "try-walks": walks }),
  PREVIEWS: fakeNamespace({}),
  RUNTIMES: fakeNamespace({
    "try-walks--pakshi": (_, privileged) => new Response(privileged ? "internal" : "Studio"),
  }),
};
const open = (url: string, init?: RequestInit) => visit(new Request<unknown, {}>(url, init), edge);

it("serves the site on both domains and opens Studio without site privileges", async () => {
  await env.DIRECTORY.put("domain:www.walks.example", "walks");
  expect(await (await open("https://walks.sites.example/")).text()).toBe("site");
  expect(await (await open("https://www.walks.example/")).text()).toBe("site");
  expect(await (await open("https://walks--studio.sites.example/")).text()).toBe("Studio");
});

it("uses the last domain lookup for half a minute, then sees a move or removal", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const key = "domain:park.example";
  const sites = {
    ...edge,
    SITES: fakeNamespace({ "try-walks": walks, "try-birds": () => new Response("birds") }),
  };
  const park = () => visit(new Request<unknown, {}>("https://park.example"), sites);
  await env.DIRECTORY.put(key, "walks");
  expect(await (await park()).text()).toBe("site");
  await env.DIRECTORY.put(key, "birds");
  vi.advanceTimersByTime(29_999);
  expect(await (await park()).text()).toBe("site");
  vi.advanceTimersByTime(1);
  expect(await (await park()).text()).toBe("birds");
  await env.DIRECTORY.delete(key);
  vi.advanceTimersByTime(30_000);
  expect((await park()).status).toBe(404);
});

it("answers for a site that stops, without a failure of its own", async () => {
  const stops = () => {
    throw new Error("It is broken.");
  };
  const answer = await visit(new Request<unknown, {}>("https://walks.sites.example/"), {
    ...edge,
    SITES: fakeNamespace({ "try-walks": stops }),
  });
  expect(answer.status).toBe(500);
});

it.each([
  "https://nobody.sites.example/",
  "https://a.walks.sites.example/",
  "https://walks--next--studio.sites.example/",
  "https://sites.example/",
  "https://unknown.example/",
])("returns 404 for an unassigned address %s", async (url) => {
  expect((await open(url)).status).toBe(404);
});

it("passes on a payment provider's notice as it came, at both addresses", async () => {
  await env.DIRECTORY.put("domain:payments.walks.example", "walks");
  const echo = async (request: Request) =>
    new Response(`${request.headers.get("Stripe-Signature")} ${await request.text()}`);
  const SITES = fakeNamespace({ "try-walks": echo });
  // A provider signs the bytes, so its spaces and its accents have to stay.
  const body = '{ "id":"evt_1",\n  "name": "Zoë" }\n';
  for (const host of ["walks.sites.example", "payments.walks.example"]) {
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
    "try-walks": ({ headers }) => new Response(headers.get("CF-IPCountry")),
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
  expect((await send("same-site")).status).toBe(403);
  expect(await (await send("same-origin")).text()).toBe("site");
  const read = await open("https://walks.sites.example/", {
    headers: { "Sec-Fetch-Site": "same-site" },
  });
  expect(await read.text()).toBe("site");
});
