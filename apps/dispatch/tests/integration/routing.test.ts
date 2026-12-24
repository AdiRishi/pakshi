import { previewKey, readDomain, routeKey, setDomain, siteName, type Route } from "@repo/domains";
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

it("rejects delayed activations after an operator revokes a pending attachment", async () => {
  expect(await setDomain(env.ROUTES, production, detach)).toMatchObject({ state: "detached" });
  expect(await setDomain(env.ROUTES, production, primary)).toBeNull();
  const retry = { ...domain(primary.hostname), previousGeneration: primary.generation };
  expect(await setDomain(env.ROUTES, production, { ...retry, action: "detach" })).toMatchObject({
    state: "detached",
  });
  expect(await setDomain(env.ROUTES, production, retry)).toBeNull();
  expect(
    await setDomain(env.ROUTES, production, {
      ...domain(primary.hostname),
      previousGeneration: retry.generation,
    }),
  ).toMatchObject({ state: "active" });
});

it("allows one owner to win a simultaneous claim and rejects a stale release of the name", async () => {
  const claims = await Promise.all(
    [production, second].map((route) => setDomain(env.ROUTES, route, primary)),
  );
  const winner = claims.find(Boolean);
  expect(claims.filter(Boolean)).toHaveLength(1);
  expect(await readDomain(env.ROUTES, primary.hostname)).toEqual(winner);
  const owner = winner?.owner === production.owner ? production : second;
  const loser = owner === production ? second : production;
  expect(await setDomain(env.ROUTES, owner, primary)).toEqual(winner);
  expect(await setDomain(env.ROUTES, loser, detach)).toBeNull();
  expect(await setDomain(env.ROUTES, owner, { ...detach, providerId: "wrong" })).toBeNull();
  expect(await setDomain(env.ROUTES, owner, detach)).toMatchObject({ state: "detached" });
  expect(await setDomain(env.ROUTES, loser, primary)).toBeNull();
  const transfer = { ...domain(primary.hostname), previousGeneration: primary.generation };
  expect(await setDomain(env.ROUTES, loser, transfer)).toMatchObject({ state: "active" });
  expect(await setDomain(env.ROUTES, owner, detach)).toBeNull();
  expect(
    await setDomain(env.ROUTES, loser, { ...detach, generation: transfer.generation }),
  ).toMatchObject({ state: "detached" });
  expect(
    await setDomain(env.ROUTES, owner, {
      ...domain(primary.hostname),
      previousGeneration: primary.generation,
    }),
  ).toBeNull();
});

it("requires one active production primary in the same project for each alias", async () => {
  expect(await setDomain(env.ROUTES, preview, primary)).toBeNull();
  expect(await setDomain(env.ROUTES, production, alias)).toBeNull();
  await setDomain(env.ROUTES, production, primary);
  expect(await setDomain(env.ROUTES, production, domain("another.example.com"))).toBeNull();
  expect(await setDomain(env.ROUTES, second, alias)).toBeNull();
  expect(await setDomain(env.ROUTES, production, alias)).toMatchObject({
    primary: { hostname: primary.hostname, generation: primary.generation },
  });
  expect(
    await setDomain(env.ROUTES, production, {
      ...domain("next.example.com"),
      primary: alias.hostname,
    }),
  ).toBeNull();
  expect(await setDomain(env.ROUTES, production, detach)).toBeNull();
});

it("never leaves a live alias behind when approval races primary detachment", async () => {
  await setDomain(env.ROUTES, production, primary);
  const [approved, detached] = await Promise.all([
    setDomain(env.ROUTES, production, alias),
    setDomain(env.ROUTES, production, detach),
  ]);
  expect([approved, detached].filter(Boolean)).toHaveLength(1);
  const active = await readDomain(env.ROUTES, primary.hostname);
  expect(active?.state).toBe(approved ? "active" : "detached");
  expect(await readDomain(env.ROUTES, alias.hostname)).toEqual(approved);
});

it("redirects only credential-free alias reads to the current primary and never caches the redirect", async () => {
  await activate(production);
  await setDomain(env.ROUTES, production, primary);
  await setDomain(env.ROUTES, production, alias);
  const url = "https://" + alias.hostname + "//outside.example/path?language=fr";
  const result = await visit(new Request(url));
  expect(result.status).toBe(307);
  expect(result.headers.get("Location")).toBe(custom + "//outside.example/path?language=fr");
  expect(result.headers.get("Cache-Control")).toContain("no-store");
  expect((await visit(new Request(url, { method: "HEAD" }))).status).toBe(307);
  expect((await visit(new Request(url, { method: "POST" }))).status).toBe(405);
  for (const credentials of [headers, { Cookie: "session=old" }, { Authorization: "Bearer old" }]) {
    expect((await visit(new Request(url, { headers: credentials }))).status).toBe(403);
  }
  await activate({ ...production, owner: "changed" });
  expect((await visit(new Request(url))).status).toBe(503);
  await activate(preview);
  expect((await visit(new Request(custom, { headers }))).status).toBe(503);
});

it("isolates the visitor grant and guest cookies when a hostname moves, even with the same access code", async () => {
  await activate(production);
  await setDomain(env.ROUTES, production, primary);
  for (const path of ["/api/ready", "/__pakshi/preview"]) {
    expect((await visit(new Request(custom + path, { method: "POST", headers }))).status).toBe(404);
  }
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
  expect((await visit(new Request(url, { headers }))).status).toBe(404);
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
