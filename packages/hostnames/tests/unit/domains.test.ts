import {
  createDomainProvider,
  normalizeDomain,
  normalizeHostname,
  ownershipRecord,
  workerDomains,
  type DomainTarget,
} from "@repo/hostnames";
import { expect, test } from "vitest";
import { z } from "zod";

const auth = { accountId: "a".repeat(32), token: "operator-token" };
const zoneId = "b".repeat(32);
const hostname = "www.walks.example";
const worker = { kind: "worker", hostname, zoneId, service: "walks-site" } satisfies DomainTarget;
const generation = "ba26e76c-b442-4569-a815-b71a5945095f";
const saas = {
  kind: "saas",
  hostname,
  zoneId,
  service: "host-dispatch",
  cname: "sites.host.example",
  generation,
} satisfies DomainTarget;
const workerId = "d".repeat(40);
const saasId = "a063df72-b600-469c-8902-44c692308f66";

function cloud(target: DomainTarget) {
  const managed = target.kind === "saas";
  const zone = {
    id: zoneId,
    name: managed ? "host.example" : "walks.example",
    status: "active",
    account: { id: auth.accountId },
  };
  const routes = managed ? [{ pattern: "*/*", script: "host-dispatch" }] : [];
  const dns = [
    { name: "sites.host.example", type: "CNAME", content: "origin.host.example", proxied: true },
  ];
  const fallback = { status: "active", origin: "origin.host.example" };
  const domainBody = z.record(z.string(), z.json());
  const domains = new Map<string, z.infer<typeof domainBody>>();
  const ownership = { txt: [["pakshi=", generation]], aliases: ["SITES.host.example."] };
  const zonePath = `/zones/${zoneId}`;
  const collection = managed
    ? `${zonePath}/custom_hostnames`
    : `/accounts/${auth.accountId}/workers/domains`;
  const success = (result: z.infer<ReturnType<typeof z.json>>) =>
    Response.json({ success: true, result });
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (
      url.origin !== "https://api.cloudflare.com" ||
      request.headers.get("Authorization") !== "Bearer operator-token" ||
      request.redirect !== "error"
    ) {
      throw new Error("Unsafe credential destination");
    }
    const path = url.pathname.slice("/client/v4".length);
    const { method } = request;
    if (method === "GET") {
      if (path === zonePath) return success(zone);
      if (path === `${zonePath}/workers/routes`) return success(routes);
      if (path === `${zonePath}/dns_records`)
        return success(dns.filter((r) => r.name === url.searchParams.get("name")));
      if (path === `${zonePath}/custom_hostnames/fallback_origin`) return success(fallback);
      if (path === collection)
        return success(
          [...domains.values()].filter((d) => d.hostname === url.searchParams.get("hostname")),
        );
    }
    if (path === collection && method === (managed ? "POST" : "PUT")) {
      const body = domainBody.parse(await request.json());
      const id = managed ? saasId : workerId;
      const domain = { ...body, id };
      domains.set(id, domain);
      return success(domain);
    }
    if (path.startsWith(`${collection}/`)) {
      const id = path.slice(collection.length + 1);
      const domain = domains.get(id);
      if (!domain)
        return Response.json(
          { success: false, errors: [{ code: 1001 }], result: null },
          { status: 404 },
        );
      if (method === "GET") return success(domain);
      if (method === "DELETE") {
        domains.delete(id);
        return success(null);
      }
    }
    throw new Error(`Unexpected Cloudflare operation ${method} ${path}`);
  };
  const provider = createDomainProvider(auth, {
    send,
    resolveTxt: async (name) => (name === "_pakshi.www.walks.example" ? ownership.txt : []),
    resolveCname: async (name) => (name === hostname ? ownership.aliases : []),
  });
  return { provider, zone, dns, fallback, routes, domains, ownership };
}

test("canonical DNS names share one proof and exclude apexes, platform hosts, IPs and URLs", () => {
  expect(ownershipRecord("WWW.Walks.Example.", generation)).toEqual({
    name: "_pakshi.www.walks.example",
    value: `pakshi=${generation}`,
  });
  for (const invalid of [
    "localhost",
    "example.com",
    "example.co.uk",
    "tenant.github.io",
    "127.0.0.1",
    "*.walks.example",
    "app.host.workers.dev",
    "branch.site.pages.dev",
    "https://www.walks.example",
    "www.walks.example:80",
    "www.walks.example/",
    "www.walks.example..",
    "www.walks.example\n",
  ])
    expect(() => normalizeHostname(invalid)).toThrow(z.ZodError);
});

test("a standalone site can use a root domain but not a shared or incomplete one", () => {
  expect(normalizeDomain("Walks.Example.")).toBe("walks.example");
  expect(normalizeDomain("www.walks.example")).toBe("www.walks.example");
  for (const invalid of ["example", "co.uk", "walks.workers.dev", "*.walks.example", "10.0.0.1"])
    expect(() => normalizeDomain(invalid)).toThrow(/custom domain/u);
});

test("a new Worker binding goes live only once Cloudflare issues its certificate", async () => {
  const { provider, domains } = cloud(worker);
  const id = await provider.attach(worker);
  expect(id).toBe(workerId);
  expect(domains.get(id)).toEqual({
    id,
    hostname,
    zone_id: zoneId,
    service: "walks-site",
    environment: "production",
    enabled: true,
    previews_enabled: false,
  });
  expect(await provider.status(worker, id)).toMatchObject({
    active: false,
    certificateStatus: "pending",
  });
  domains.set(id, { ...domains.get(id), cert_id: "issued" });
  expect(await provider.status(worker, id)).toMatchObject({
    active: true,
    certificateStatus: "active",
  });
  await provider.detach(worker, id);
  await provider.detach(worker, id);
  expect(domains.has(id)).toBe(false);
});

test("a new Worker domain cannot displace existing DNS, wildcard DNS or matching routes", async () => {
  const { provider, dns, routes, domains } = cloud(worker);
  const record = { name: hostname, type: "CNAME", content: "existing.example.com", proxied: true };
  dns.push(record);
  await expect(provider.attach(worker)).rejects.toThrow(/DNS/);
  record.name = "*.walks.example";
  await expect(provider.attach(worker)).rejects.toThrow(/DNS/);
  dns.pop();
  routes.push({ pattern: "https://*.walks.example/admin/*", script: "existing" });
  await expect(provider.attach(worker)).rejects.toThrow(/route/);
  expect([...domains.values()]).toEqual([]);
});

test("a mismatched account, zone or disabled zone cannot authorize attachment", async () => {
  const { provider, zone, domains } = cloud(worker);
  zone.account.id = "f".repeat(32);
  await expect(provider.attach(worker)).rejects.toThrow(/account/);
  zone.account.id = auth.accountId;
  zone.status = "pending";
  await expect(provider.attach(worker)).rejects.toThrow(/active zone/);
  zone.status = "active";
  zone.name = "alks.example";
  await expect(provider.attach(worker)).rejects.toThrow(/zone/);
  expect([...domains.values()]).toEqual([]);
});

test.each([
  { service: "unrelated" },
  { environment: "preview" },
  { zone_id: "0".repeat(32) },
  { hostname: "other.walks.example" },
  { id: "c".repeat(32) },
])("a changed binding cannot be activated or deleted under the saved ID (%j)", async (changes) => {
  const { provider, domains } = cloud(worker);
  const id = await provider.attach(worker);
  const replacement = { ...domains.get(id), ...changes };
  domains.set(id, replacement);
  await expect(provider.status(worker, id)).rejects.toThrow(/different/);
  await expect(provider.detach(worker, id)).rejects.toThrow(/different/);
  expect(domains.get(id)).toEqual(replacement);
});

test.each([worker, saas])("a pre-existing $kind binding cannot be adopted", async (target) => {
  const { provider, domains } = cloud(target);
  const id = await provider.attach(target);
  const original = domains.get(id);
  await expect(provider.attach(target)).rejects.toThrow(/existing/);
  expect(domains.get(id)).toBe(original);
});

test("a SaaS claim needs a new TXT proof even if earlier ownership and DNS still point here", async () => {
  const { provider, ownership, domains } = cloud(saas);
  ownership.txt = [["pakshi=4b055fbb-645d-4517-bd8a-5b98010a121b"]];
  await expect(provider.attach(saas)).rejects.toThrow(/TXT/);
  expect([...domains.values()]).toEqual([]);
});

test("SaaS reports ownership and DCV records, then checks both statuses and current DNS", async () => {
  const { provider, ownership, domains } = cloud(saas);
  const id = await provider.attach(saas);
  expect(domains.get(id)).toEqual({ id: saasId, hostname, ssl: { method: "txt", type: "dv" } });
  const binding = {
    id,
    hostname,
    status: "pending",
    ownership_verification: {
      type: "txt",
      name: "_cf-custom-hostname.www.walks.example",
      value: "cf-token",
    },
    ssl: {
      status: "pending_validation",
      validation_records: [
        { txt_name: "_acme-challenge.www.walks.example", txt_value: "dcv-token" },
      ],
    },
  };
  domains.set(id, binding);
  expect(await provider.status(saas, id)).toEqual({
    active: false,
    hostnameStatus: "pending",
    certificateStatus: "pending_validation",
    records: expect.arrayContaining([
      { type: "CNAME", name: hostname, value: "sites.host.example" },
      { type: "TXT", name: "_pakshi.www.walks.example", value: `pakshi=${generation}` },
      { type: "TXT", name: "_cf-custom-hostname.www.walks.example", value: "cf-token" },
      { type: "TXT", name: "_acme-challenge.www.walks.example", value: "dcv-token" },
    ]),
  });
  binding.status = "active";
  expect((await provider.status(saas, id)).active).toBe(false);
  binding.ssl.status = "active";
  expect((await provider.status(saas, id)).active).toBe(true);
  ownership.aliases = ["other.host.example"];
  expect((await provider.status(saas, id)).active).toBe(false);
  ownership.aliases = ["sites.host.example"];
  ownership.txt = [];
  expect((await provider.status(saas, id)).active).toBe(false);
  await provider.detach(saas, id);
  expect(domains.has(id)).toBe(false);
});

test("SaaS requires the configured fallback, proxy and exclusive dispatcher route", async () => {
  const { provider, domains, fallback, routes, dns } = cloud(saas);
  fallback.status = "pending";
  await expect(provider.attach(saas)).rejects.toThrow(/active/);
  fallback.status = "active";
  dns.splice(0);
  await expect(provider.attach(saas)).rejects.toThrow(/proxied/);
  routes.push({ pattern: "www.walks.example/admin/*", script: "other" });
  await expect(provider.attach(saas)).rejects.toThrow(/dispatcher/);
  domains.set(saasId, { id: saasId, hostname });
  routes.splice(0, 2, { pattern: "*/*", script: "replacement" });
  await expect(provider.detach(saas, saasId)).rejects.toThrow(/dispatcher/);
  expect(domains.get(saasId)).toEqual({ id: saasId, hostname });
});

test("a customer CNAME may be absent during setup but cannot point to another service", async () => {
  const { provider, ownership, domains } = cloud(saas);
  ownership.aliases = ["previous.host.example"];
  await expect(provider.attach(saas)).rejects.toThrow(/CNAME/);
  expect([...domains.values()]).toEqual([]);
  ownership.aliases = [];
  expect(await provider.attach(saas)).toBe(saasId);
});

test("an absent TXT record is pending while a DNS lookup failure is actionable", async () => {
  const missing = createDomainProvider(auth, {
    resolveTxt: async () => {
      throw Object.assign(new Error("missing"), { code: "ENODATA" });
    },
  });
  expect(await missing.verifyOwnership(hostname, generation)).toBe(false);
  const unavailable = createDomainProvider(auth, {
    resolveTxt: async () => {
      throw Object.assign(new Error("timed out"), { code: "ETIMEOUT" });
    },
  });
  await expect(unavailable.verifyOwnership(hostname, generation)).rejects.toThrow(/timed out/);
});

test("a provider error reports its code without exposing the provider's private response", async () => {
  const provider = createDomainProvider(auth, {
    send: async () =>
      Response.json(
        { success: false, errors: [{ code: 10000, message: auth.token }], result: null },
        { status: 403 },
      ),
  });
  await expect(provider.detach(worker, workerId)).rejects.toThrow(
    /^Cloudflare returned HTTP 403 \(codes 10000\)\.$/,
  );
});

test("a site takes a hostname with a zone and no other owner, and detaches only its own", async () => {
  const zones = [
    { id: zoneId, name: "walks.example", status: "active", account: { id: auth.accountId } },
  ];
  const domains = [
    { id: "one", hostname: "tickets.walks.example", service: "tickets" },
    { id: "two", hostname: "www.walks.example", service: "walks" },
  ];
  const records = [
    { name: "old.walks.example", type: "CNAME" },
    { name: "walks.example", type: "MX" },
    // Cloudflare adds this record for a hostname that a Worker already serves.
    { name: "www.walks.example", type: "AAAA" },
  ];
  const input = z.object({ hostname: z.string(), service: z.string() });
  const send: typeof fetch = async (url, init) => {
    const request = new Request(url, init);
    const { pathname, searchParams } = new URL(request.url);
    if (request.method === "PUT") domains.push({ id: "new", ...input.parse(await request.json()) });
    if (request.method === "DELETE")
      domains.splice(
        domains.findIndex(({ id }) => pathname.endsWith("/" + id)),
        1,
      );
    const [name, service] = [searchParams.get("hostname"), searchParams.get("service")];
    const result = pathname.includes("/workers/domains")
      ? domains.filter((domain) => domain.hostname === name || domain.service === service)
      : (pathname.endsWith("/dns_records") ? records : zones).filter(
          ({ name }) => name === searchParams.get("name"),
        );
    return Response.json({ success: true, result });
  };
  const { attach, detach, list } = workerDomains(auth, "walks", send);
  for (const hostname of ["walks.example", "www.walks.example", "a.b.walks.example"])
    await attach(hostname);
  await expect(attach("www.wlaks.example")).rejects.toThrow(/no zone for www\.wlaks\.example/u);
  await expect(attach("tickets.walks.example")).rejects.toThrow(/Worker tickets already uses/u);
  await expect(attach("old.walks.example")).rejects.toThrow(/CNAME record/u);
  await detach("walks.example");
  await detach("tickets.walks.example");
  expect(await list()).toEqual(["a.b.walks.example", "www.walks.example"]);
  expect(domains.map(({ hostname }) => hostname)).toContain("tickets.walks.example");
});
