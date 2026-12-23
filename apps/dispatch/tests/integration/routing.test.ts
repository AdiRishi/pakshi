import { previewKey, siteName, type Route } from "@repo/domains";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import dispatcher from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      ROUTES: R2Bucket;
      DRAFT_PREVIEWS: R2Bucket;
      LIVE: Fetcher;
      DRAFT: Fetcher;
    }
  }
}

const build = {
  project: "weekend-walks",
  buildId: "a".repeat(64),
  deployment: 7,
  attempt: "b34c2b85-de06-48ad-94b1-bd3f31046409",
  hostname: "club.example",
  owner: "owner",
  activatedBy: "team",
  accessDigest: "dd61c07f9886de9da8afc46e0718a2d36dc9ad098c825a1e8e35e38e8e122983",
};

const production: Route = {
  ...build,
  environment: "production",
  site: siteName({ ...build, environment: "production" }),
  runtime: "runtime-production-weekend-walks",
};

const preview: Route = {
  ...build,
  environment: "preview",
  site: siteName({ ...build, environment: "preview" }),
  runtime: "runtime-preview-weekend-walks",
  expiresAt: Date.now() + 60_000,
};

const headers = { "X-Pakshi-Access": "access-code" };
const address = "https://club.example";

async function activate(route: Route) {
  await env.ROUTES.put("routes/club.example", JSON.stringify(route));
}

function visit(request: Request) {
  return dispatcher.fetch(request, {
    ROUTES: env.ROUTES,
    DRAFT_PREVIEWS: env.DRAFT_PREVIEWS,
    PRODUCTION: {
      get(name) {
        if (name !== production.site) throw new Error("Worker not found");
        return env.LIVE;
      },
    },
    PREVIEW: {
      get(name) {
        if (name !== preview.site) throw new Error("Worker not found");
        return env.DRAFT;
      },
    },
  });
}

it("keeps the host credential out of site code while passing guest cookies and form bodies", async () => {
  await activate(production);
  const login = await visit(new Request(`${address}/__pakshi/access`, { method: "POST", headers }));
  const auth = login.headers.get("Set-Cookie");
  expect(auth).toContain("HttpOnly");
  const cookie = `guest=walker; ${auth?.split(";")[0]}`;
  const result = await visit(
    new Request(address, { method: "POST", headers: { cookie }, body: "places=5" }),
  );
  expect(await result.json()).toEqual({
    site: "live",
    cookie: "guest=walker",
    token: null,
    body: "places=5",
  });
});

it("blocks visitors without the private credential", async () => {
  await activate(production);
  const response = await visit(new Request(address, { headers: { "X-Pakshi-Access": "wrong" } }));
  expect(response.status).toBe(403);
});

it("honours preview expiry even after serving the same route", async () => {
  await activate(preview);
  const result = await visit(new Request(address, { headers }));
  expect(await result.json()).toMatchObject({ site: "draft", token: null });
  await activate({ ...preview, expiresAt: Date.now() - 1 });
  expect((await visit(new Request(address, { headers }))).status).toBe(410);
});

it("distinguishes an unknown host from a route copied from a different host", async () => {
  expect((await visit(new Request(address, { headers }))).status).toBe(404);
  await activate({ ...production, hostname: "other.example" });
  expect((await visit(new Request(address, { headers }))).status).toBe(503);
});

it("rejects a route that identifies an existing Worker as a different deployment", async () => {
  await activate({ ...production, deployment: 8 });
  expect((await visit(new Request(address, { headers }))).status).toBe(503);
});

function previewPost(token: string) {
  const body = new URLSearchParams({ token }).toString();
  return new Request(address + "/__pakshi/preview", {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: "guest=walker",
    },
  });
}

it("lets a staff preview reach the selected private release once without a visitor cookie", async () => {
  await activate(production);
  const token = crypto.randomUUID();
  await env.DRAFT_PREVIEWS.put(previewKey(production, token), String(Date.now() + 60_000));
  const results = await Promise.all([visit(previewPost(token)), visit(previewPost(token))]);
  const allowed = results.filter((result) => result.ok);
  expect(allowed).toHaveLength(1);
  const response = allowed[0];
  expect(response?.headers.get("Set-Cookie")).toBeNull();
  expect(response?.headers.get("Cache-Control")).toContain("no-store");
  expect(await response?.json()).toEqual({
    site: "live",
    cookie: null,
    token: null,
    body: "token=" + token,
  });
  expect((await visit(previewPost(token))).status).toBe(403);
  expect((await visit(new Request(address))).status).toBe(403);
});

it("rejects expired draft links and grants issued for a previous deployment", async () => {
  const token = crypto.randomUUID();
  await activate(production);
  await env.DRAFT_PREVIEWS.put(previewKey(production, token), String(Date.now() - 1));
  expect((await visit(previewPost(token))).status).toBe(410);
  const previous = {
    ...production,
    site: siteName({ ...production, deployment: 6 }),
    deployment: 6,
  };
  const old = crypto.randomUUID();
  await env.DRAFT_PREVIEWS.put(previewKey(previous, old), String(Date.now() + 60_000));
  expect((await visit(previewPost(old))).status).toBe(403);
});
