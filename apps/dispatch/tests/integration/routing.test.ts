import { previewKey, routeKey, setDomain, siteName, type Route } from "@repo/domains";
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
  schema: "b".repeat(64),
  installationBuild: "a".repeat(64),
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

const other = { ...production, project: "another", hostname: "another.example", owner: "another" };
const second: Route = { ...other, site: siteName(other), runtime: "runtime-production-another" };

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
        if (name !== production.site && name !== second.site) throw new Error("Worker not found");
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

it("admits visitors with the host's credential and keeps it out of site code", async () => {
  await activate(production);
  const wrong = { "X-Pakshi-Access": "wrong" };
  expect((await visit(new Request(address, { headers: wrong }))).status).toBe(403);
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

it("honours preview expiry even after serving the same route", async () => {
  await activate(preview);
  const result = await visit(new Request(address, { headers }));
  expect(await result.json()).toMatchObject({ site: "draft", token: null });
  await activate({ ...preview, expiresAt: Date.now() - 1 });
  expect((await visit(new Request(address, { headers }))).status).toBe(410);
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

it("opens a staff preview once, before it expires, without a visitor cookie", async () => {
  await activate(production);
  const issue = async (expiresAt: number) => {
    const token = crypto.randomUUID();
    await env.DRAFT_PREVIEWS.put(previewKey(production, token), String(expiresAt));
    return token;
  };
  const token = await issue(Date.now() + 60_000);
  const response = await visit(previewPost(token));
  expect(response.headers.get("Set-Cookie")).toBeNull();
  expect(await response.json()).toEqual({
    site: "live",
    cookie: null,
    token: null,
    body: "token=" + token,
  });
  expect((await visit(previewPost(token))).status).toBe(403);
  expect((await visit(previewPost(await issue(Date.now() - 1)))).status).toBe(410);
});

function domain(hostname: string) {
  return {
    action: "activate",
    hostname,
    generation: crypto.randomUUID(),
    providerId: "provider-" + hostname,
  } as const;
}

const primary = domain("walks.example.com");
const alias = { ...domain("trails.example.com"), primary: primary.hostname };
const detach = { ...primary, action: "detach" } as const;
const custom = "https://" + primary.hostname;

it("points an alias at the primary domain of its own project, while there is one", async () => {
  expect(await setDomain(env.ROUTES, production, alias)).toBeNull();
  await setDomain(env.ROUTES, production, primary);
  expect(await setDomain(env.ROUTES, second, alias)).toBeNull();
  expect(await setDomain(env.ROUTES, production, alias)).toMatchObject({
    primary: { hostname: primary.hostname },
  });
  expect(await setDomain(env.ROUTES, production, detach)).toBeNull();
});

it("redirects an alias to its primary domain, and refuses requests with credentials", async () => {
  await activate(production);
  await setDomain(env.ROUTES, production, primary);
  await setDomain(env.ROUTES, production, alias);
  const url = "https://" + alias.hostname + "//outside.example/path?language=fr";
  const result = await visit(new Request(url));
  expect(result.status).toBe(307);
  expect(result.headers.get("Location")).toBe(custom + "//outside.example/path?language=fr");
  expect(result.headers.get("Cache-Control")).toContain("no-store");
  for (const credentials of [headers, { Cookie: "session=old" }, { Authorization: "Bearer old" }]) {
    expect((await visit(new Request(url, { headers: credentials }))).status).toBe(403);
  }
});

it("isolates the visitor grant and guest cookies when a hostname moves, even with the same access code", async () => {
  await activate(production);
  await setDomain(env.ROUTES, production, primary);
  const login = await visit(new Request(custom + "/__pakshi/access", { method: "POST", headers }));
  const grant = login.headers.get("Set-Cookie")?.split(";")[0];
  const url = custom + "/api/guest";
  const guest = await visit(new Request(url, { headers: { Cookie: String(grant) } }));
  const cookie = grant + "; " + guest.headers.get("Set-Cookie")?.split(";")[0];
  const session = await visit(new Request(url, { headers: { cookie } }));
  expect(await session.json()).toEqual({
    url,
    token: null,
    authorization: null,
    cookie: "__Host-guest=walker",
  });

  await setDomain(env.ROUTES, production, detach);
  await env.ROUTES.put(routeKey(second.hostname), JSON.stringify(second));
  await setDomain(env.ROUTES, second, {
    ...domain(primary.hostname),
    previousGeneration: primary.generation,
  });
  expect((await visit(new Request(url, { headers: { cookie } }))).status).toBe(403);
  const moved = await visit(
    new Request(url, {
      headers: { ...headers, cookie: cookie + "; session=old", Authorization: "Bearer old" },
    }),
  );
  expect(await moved.json()).toEqual({ url, token: null, authorization: null, cookie: null });
});
