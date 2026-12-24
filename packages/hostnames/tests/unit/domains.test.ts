import { customerDomains, normalizeDomain, workerDomains } from "@repo/hostnames";
import { expect, test } from "vitest";
import { z } from "zod";

const auth = { accountId: "a".repeat(32), token: "operator-token" };
const zoneId = "b".repeat(32);

test("nobody can use a shared or incomplete domain", () => {
  expect(normalizeDomain("Walks.Example.")).toBe("walks.example");
  expect(normalizeDomain("WWW.Walks.Example")).toBe("www.walks.example");
  for (const invalid of ["co.uk", "walks.workers.dev", "*.walks.example", "10.0.0.1"])
    expect(() => normalizeDomain(invalid)).toThrow(/custom domain/u);
});

test("a customer's domain needs the project's own TXT record, even if its CNAME already points here", async () => {
  const connected = new Map<string, string>();
  const claims = new Map<string, string>();
  const text = new Set<string>();
  const send: typeof fetch = async (url, init) => {
    const request = new Request(url, init);
    const { pathname, searchParams } = new URL(request.url);
    const result = (found: Record<string, string>[]) =>
      Response.json({ success: true, result: found });
    if (pathname.endsWith("/zones"))
      return result(
        searchParams.get("name") === "sites.example"
          ? [{ id: zoneId, name: "sites.example", status: "active" }]
          : [],
      );
    expect(pathname).toContain(`/zones/${zoneId}/custom_hostnames`);
    if (request.method === "POST") {
      const { hostname } = z.object({ hostname: z.string() }).parse(await request.json());
      connected.set("id-" + hostname, hostname);
    }
    if (request.method === "DELETE") connected.delete(pathname.split("/").at(-1) ?? "");
    return result([...connected].map(([id, hostname]) => ({ id, hostname })));
  };
  const project = (name: string) =>
    customerDomains(auth, {
      site: `${name}.sites.example`,
      proof: (hostname) => `${name}-may-use-${hostname}`,
      async claim(hostname) {
        if ((claims.get(hostname) ?? name) !== name) throw new Error("Another project has it.");
        claims.set(hostname, name);
      },
      release: async (hostname) => void claims.delete(hostname),
      send,
      dns: { hasText: async (_name, value) => text.has(value), isPublished: async () => true },
    });
  const [walks, rides] = [project("walks"), project("rides")];
  const hostname = "www.club.example";
  const records = [
    { type: "CNAME", name: hostname, value: "walks.sites.example" },
    { type: "TXT", name: "_pakshi." + hostname, value: "pakshi=walks-may-use-" + hostname },
  ];

  expect(await walks.attach(hostname)).toEqual({ records, waiting: true });
  expect([...connected, ...claims]).toEqual([]);
  text.add("pakshi=walks-may-use-" + hostname);
  expect(await walks.attach(hostname)).toEqual({ records, waiting: false });
  expect(await walks.attach(hostname)).toEqual({ records, waiting: false });
  expect([...connected.values()]).toEqual([hostname]);

  expect(await rides.attach(hostname)).toMatchObject({ waiting: true });
  text.add("pakshi=rides-may-use-" + hostname);
  await expect(rides.attach(hostname)).rejects.toThrow("Another project");
  await walks.detach(hostname);
  expect([...connected, ...claims]).toEqual([]);
  expect(await rides.attach(hostname)).toMatchObject({ waiting: false });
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
