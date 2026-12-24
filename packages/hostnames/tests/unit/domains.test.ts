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

test("only a standalone site can use a root domain, and nobody a shared or incomplete one", () => {
  expect(ownershipRecord("WWW.Walks.Example.", generation)).toEqual({
    name: "_pakshi.www.walks.example",
    value: `pakshi=${generation}`,
  });
  expect(normalizeDomain("Walks.Example.")).toBe("walks.example");
  expect(() => normalizeHostname("walks.example")).toThrow(z.ZodError);
  for (const invalid of ["co.uk", "walks.workers.dev", "*.walks.example", "10.0.0.1"]) {
    expect(() => normalizeHostname(invalid)).toThrow(z.ZodError);
    expect(() => normalizeDomain(invalid)).toThrow(/custom domain/u);
  }
});

test("a new Worker binding goes live only once Cloudflare issues its certificate", async () => {
  const { provider, domains } = cloud(worker);
  const id = await provider.attach(worker);
  expect(id).toBe(workerId);
  expect(domains.get(id)).toMatchObject({ hostname, zone_id: zoneId, service: "walks-site" });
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
  expect(domains.has(id)).toBe(false);
});

test("a new domain cannot displace existing DNS, a matching route or another binding", async () => {
  const { provider, dns, routes, domains } = cloud(worker);
  dns.push({ name: hostname, type: "CNAME", content: "existing.example.com", proxied: true });
  await expect(provider.attach(worker)).rejects.toThrow(/DNS/);
  dns.pop();
  routes.push({ pattern: "https://*.walks.example/admin/*", script: "existing" });
  await expect(provider.attach(worker)).rejects.toThrow(/route/);
  expect([...domains.values()]).toEqual([]);
  routes.pop();
  await provider.attach(worker);
  await expect(provider.attach(worker)).rejects.toThrow(/existing/);
});

test("a binding that now serves another Worker cannot be activated or deleted", async () => {
  const { provider, domains } = cloud(worker);
  const id = await provider.attach(worker);
  const replacement = { ...domains.get(id), service: "unrelated" };
  domains.set(id, replacement);
  await expect(provider.status(worker, id)).rejects.toThrow(/different/);
  await expect(provider.detach(worker, id)).rejects.toThrow(/different/);
  expect(domains.get(id)).toEqual(replacement);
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
