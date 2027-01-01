import { accountId } from "@repo/testing/cloudflare";
import { expect, it } from "vitest";

import { openFolder, writeBuildScript } from "../run-command.ts";

const day = 86_400_000;
const since = Date.UTC(2027, 0, 1);
const absent = {
  total: null,
  observedAt: null,
  estimate: null,
  coverage: "unavailable",
  stale: false,
  gap: null,
};
const report = {
  currency: "USD",
  restoredAt: since + 500,
  today: { since, until: since + 4_000_000, subtotal: null },
  latestCompleted: { since: since - 7 * day, until: since, subtotal: null },
  previousCompleted: { since: since - 14 * day, until: since - 7 * day, subtotal: null },
  meters: [
    {
      meter: "search.remote",
      feature: "search",
      label: "Remote search attempts",
      producer: "search",
      unit: "requests",
      aggregation: "total",
      today: {
        total: 3,
        observedAt: since + 1000,
        estimate: null,
        coverage: "partial",
        stale: true,
        gap: "rewind",
      },
      latestCompleted: { ...absent, gap: "rewind" },
      previousCompleted: { ...absent, gap: "rewind" },
      change: null,
    },
  ],
};

it("prints the standalone report unchanged as JSON and identifies missing and stale readings in text", async ({
  onTestFinished,
}) => {
  const folder = await openFolder(onTestFinished, { NODE_OPTIONS: "--import ./account.mjs" });
  await writeBuildScript(folder, "");
  await folder.write("pakshi.json", JSON.stringify({ account: accountId, name: "school" }));
  await folder.write(
    "account.mjs",
    `
    import { fakeAccount } from "${import.meta.resolve("@repo/testing/cloudflare")}";
    const account = fakeAccount();
    process.env.CLOUDFLARE_API_TOKEN = account.token;
    account.buckets.add("school-files");
    for (const name of ["school", "school-runtime"]) {
      const id = crypto.randomUUID();
      account.workers.set(name, {
        name, tags: ["pakshi:school"], subdomain: { enabled: true, previews_enabled: false },
        versions: [{ id, annotations: { "workers/tag": "build=school secrets=0 release=1" },
          main_module: "index.js", compatibility_date: "2026-12-01", bindings: [] }],
        deployments: [[{ version_id: id, percentage: 100 }]],
      });
    }
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.url !== "https://school-runtime.try.workers.dev/deploy/usage")
        return account.fetch(request);
      if (!request.headers.get("authorization")?.startsWith("Bearer everything."))
        return new Response(null, { status: 404 });
      const { days } = await request.json();
      if (days !== 7 && days !== 1)
        return Response.json({ refused: "Unexpected period" }, { status: 422 });
      const report = ${JSON.stringify(report)};
      if (days === 1) {
        report.latestCompleted.since = ${since - day};
        report.previousCompleted = { since: ${since - 2 * day}, until: ${since - day}, subtotal: null };
      }
      return Response.json(report);
    };
  `,
  );
  const json = await folder.pakshi("usage", "--json");
  expect(json.code).toBe(0);
  expect(JSON.parse(json.stdout)).toEqual(report);
  const text = await folder.pakshi("usage", "--days", "1");
  expect(text.code).toBe(0);
  expect(text.stdout).toContain("2026-12-31T00:00:00");
  expect(text.stdout).toContain("3 requests");
  expect(text.stdout).toMatch(/partial.*stale.*gap/iu);
  expect(text.stdout).toMatch(/unavailable/iu);
});

it("refuses a hosted project before asking for account access", async ({ onTestFinished }) => {
  const folder = await openFolder(onTestFinished);
  await writeBuildScript(folder, "");
  await folder.write(
    "pakshi.json",
    JSON.stringify({ origin: "https://console.example", cloud: "school" }),
  );
  const result = await folder.pakshi("usage", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "NotOnCloud" } });
});
