import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const projectId = "0b5f0c4e-7c1d-4f0e-9d0b-2f6f2a7c9e11";
const service = () => exports.HostedTurnstile({ props: { projectId, name: "walks" } });

it("checks the exact bound project, active custom domain and preview before accepting a token", async () => {
  await env.BUILDS.put(
    "turnstile/widgets",
    JSON.stringify([
      { name: "host", sitekey: "shared", secret: "test-secret", domains: ["sites.example"] },
      { name: "custom", sitekey: "custom", secret: "test-secret", domains: ["news.example"] },
    ]),
  );
  const verifier = service();
  expect(await verifier.sitekey("walks.sites.example")).toBe("shared");
  expect(await verifier.sitekey("other.sites.example")).toBeNull();
  expect(await verifier.sitekey("news.example")).toBeNull();
  await env.BUILDS.put("domains/news.example", projectId);
  expect(await verifier.sitekey("news.example")).toBe("custom");
  const challenge = { hostname: "news.example", token: "accepted", action: "comment" };
  expect(await verifier.verify(challenge)).toBe("verified");
  expect(await verifier.verify({ ...challenge, action: "review" })).toBe("rejected");
  expect(await verifier.verify({ ...challenge, hostname: "walks.sites.example" })).toBe("rejected");
  await env.BUILDS.put("domains/news.example", "new-owner");
  expect(await verifier.sitekey("news.example")).toBeNull();
  const preview = exports.HostedTurnstile({
    props: { projectId, name: "p--test", previewId: "test" },
  });
  await env.BUILDS.put("previews/p--test/until", String(Date.now() + 60000));
  expect(await preview.sitekey("p--test.sites.example")).toBe("shared");
  await env.BUILDS.delete("previews/p--test/until");
  expect(await preview.sitekey("p--test.sites.example")).toBeNull();
});

it("reports only the current owner's outcomes in the hosted dashboard", async () => {
  const owner = {
    projectId,
    organizationId: crypto.randomUUID(),
    ownership: 0,
    since: new Date(Date.now() - 1000),
  };
  await exports.default.updateUsageOwner(owner, { kind: "register" });
  await service().record("action", "expired");
  const reports = await exports.default.readSiteUsage([owner], 1);
  expect(reports[0]?.report.meters).toMatchObject([
    { meter: "turnstile.action.expired", today: { total: 1 } },
  ]);
  expect(
    await exports.default.readSiteUsage([{ ...owner, organizationId: crypto.randomUUID() }], 1),
  ).toEqual([]);
});
