import { publishDomain, routeKey, workerName, type Route } from "@repo/domains";
import { env } from "cloudflare:workers";
import { beforeEach, expect, it } from "vitest";

import dispatcher from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      ROUTES: R2Bucket;
    }
  }
}

const release = (project: string): Route => ({
  project,
  buildId: "a".repeat(64),
  deployment: 7,
  site: workerName(project, "site", "0".repeat(12)),
  runtime: workerName(project, "runtime", "0".repeat(12)),
});

beforeEach(async () => {
  for (const project of ["walks", "rides", "broken"])
    await env.ROUTES.put(routeKey(project), JSON.stringify(release(project)));
});

/** Each site's own code, by the name of its Worker. */
const sites = new Map(
  ["walks", "rides", "broken"].map((project) => [
    release(project).site,
    async (request: Request) => {
      if (project === "broken") throw new Error("The site's code failed.");
      const { pathname } = new URL(request.url);
      return Response.json(
        {
          project,
          url: request.url,
          cookie: request.headers.get("Cookie"),
          authorization: request.headers.get("Authorization"),
          body: await request.text(),
        },
        {
          headers: {
            "Set-Cookie": "basket=2; Path=/shop",
            ...(pathname === "/photo" && { "Cache-Control": "public, max-age=31536000" }),
          },
        },
      );
    },
  ]),
);

function visit(url: string, init?: RequestInit) {
  return dispatcher.fetch(new Request(url, { redirect: "manual", ...init }), {
    SITE_ADDRESS: "*-club.example",
    ROUTES: env.ROUTES,
    SITES: {
      get(name) {
        const fetch = sites.get(name);
        if (!fetch) throw new Error("Worker not found");
        return { fetch: (input, init) => fetch(new Request(input, init)) };
      },
    },
  });
}

it("shows a site to everyone and passes on what the visitor sent", async () => {
  const url = "https://walks-club.example/book?places=5";
  const headers = { Cookie: "basket=1", Authorization: "Bearer visitor" };
  const page = await visit(url, { method: "POST", headers, body: "places=5" });
  expect(page.headers.getSetCookie()).toEqual(["basket=2; Path=/shop"]);
  expect(await page.json()).toEqual({
    project: "walks",
    url,
    cookie: "basket=1",
    authorization: "Bearer visitor",
    body: "places=5",
  });
});

it("keeps the site's own cache rule, and lets no shared cache store an unmarked page", async () => {
  const rule = async (path: string) =>
    (await visit("https://walks-club.example" + path)).headers.get("Cache-Control");
  expect(await rule("/photo")).toBe("public, max-age=31536000");
  expect(await rule("/account")).toBe("private, no-cache");
});

it("tells an address without a site from a site that fails, and the other sites go on", async () => {
  expect((await visit("https://unused-club.example")).status).toBe(404);
  expect((await visit("https://unknown.example")).status).toBe(404);
  expect((await visit("https://broken-club.example")).status).toBe(503);
  expect((await visit("https://rides-club.example")).status).toBe(200);
});

it("shows a customer's domain only as long as a project has it", async () => {
  const hostname = "www.club.example.com";
  const visitor = () => visit(`https://${hostname}/`, { headers: { Cookie: "basket=1" } });
  await publishDomain(env.ROUTES, hostname, "walks");
  expect(await (await visitor()).json()).toMatchObject({ project: "walks", cookie: "basket=1" });
  await publishDomain(env.ROUTES, hostname, null);
  expect((await visitor()).status).toBe(404);
});
