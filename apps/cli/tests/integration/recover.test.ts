import { chmod } from "node:fs/promises";
import { join } from "node:path";

import { accountId } from "@repo/testing/cloudflare";
import { expect, it, vi } from "vitest";

import { type OnFinish, openFolder, writeBuildScript } from "../run-command.ts";

const callback = "http://127.0.0.1:35569/confirm";
const link = "https://school-runtime.try.workers.dev/studio/succession#the-private-link";
const pending = {
  id: "0f6c2f0e-51c6-4f3a-9a53-0c1f5f6f2b11",
  email: "maya@school.example",
  displaced: "olga@school.example",
  reason: "Olga left <suddenly>.",
  requestedAt: Date.UTC(2027, 0, 1),
  deadline: Date.UTC(2027, 0, 2),
  expiresAt: Date.UTC(2027, 0, 9),
  state: "open",
  invitation: null,
  notices: { accepted: 1, waiting: 0, failed: 0 },
};

/** A standalone site that is ready for the invitation, and a browser that the command can open. */
async function openSchool(onTestFinished: OnFinish, account = accountId) {
  const folder = await openFolder(onTestFinished, { NODE_OPTIONS: "--import ./account.mjs" });
  await writeBuildScript(folder, "");
  await folder.write("pakshi.json", JSON.stringify({ account: accountId, name: "school" }));
  for (const name of ["open", "xdg-open"]) {
    await folder.write(name, `#!/bin/sh\necho "$1" > opened\n`);
    await chmod(join(folder.path, name), 0o755);
  }
  await folder.write(
    "account.mjs",
    `
    import { appendFileSync } from "node:fs";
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
    const status = { account: ${JSON.stringify(account)}, studio: "https://school-runtime.try.workers.dev",
      pending: ${JSON.stringify(pending)}, lastCompletedAt: null };
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const { pathname } = new URL(request.url);
      if (!pathname.startsWith("/deploy/studio-recovery")) return account.fetch(request);
      if (request.method === "GET") return Response.json(status);
      const body = await request.json();
      appendFileSync("asked", JSON.stringify({ pathname, body }) + "\\n");
      if (pathname.endsWith("/start")) {
        const authorize = new URL("https://dash.cloudflare.com/oauth2/auth");
        authorize.searchParams.set("state", "the-state");
        return Response.json({ authorize: authorize.href, expiresAt: Date.now() + 600_000 });
      }
      return Response.json({ status, url: ${JSON.stringify(link)} });
    };
  `,
  );
  return {
    ...folder,
    asked: async () =>
      (await folder.read("asked"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    /** The page that the command opens for the administrator. */
    review: () =>
      vi.waitFor(
        async () => {
          const address = (await folder.read("opened")).trim();
          return (await fetch(address)).text();
        },
        { timeout: 10_000 },
      ),
  };
}

it("shows the decision before Cloudflare and keeps the code and the private link out of the terminal", async ({
  onTestFinished,
}) => {
  const school = await openSchool(onTestFinished);
  const command = school.pakshi("recover", "invite", "--client", "own-client", "--link", "--json");
  const review = await school.review();
  expect(review).toContain("maya@school.example");
  expect(review).toContain("Olga left &#60;suddenly&#62;.");
  expect(review).toContain("https://dash.cloudflare.com/oauth2/auth?state=the-state");

  for (const reply of [
    "?state=another&code=c",
    "?state=the-state",
    "?state=the-state&state=the-state&code=c",
    "?state=the-state&code=c&code=d",
  ])
    expect((await fetch(callback + reply)).status).toBe(400);
  const done = await fetch(`${callback}?state=the-state&code=the-code`);
  expect(await done.text()).toContain(link);

  const { code, stdout, stderr } = await command;
  expect(code).toBe(0);
  expect(JSON.parse(stdout)).toMatchObject({ pending: { id: pending.id } });
  expect(stdout + stderr).not.toMatch(/the-private-link|the-code|the-state/u);
  expect(await school.asked()).toEqual([
    {
      pathname: "/deploy/studio-recovery/start",
      body: {
        client: "own-client",
        accountName: "Mill Street",
        decision: {
          kind: "invite",
          id: pending.id,
          previous: null,
          handoff: true,
          unnotified: false,
        },
      },
    },
    {
      pathname: "/deploy/studio-recovery/confirm",
      body: { state: "the-state", code: "the-code" },
    },
  ]);
});

it("sends nothing to the site when the administrator declines at Cloudflare", async ({
  onTestFinished,
}) => {
  const school = await openSchool(onTestFinished);
  const command = school.pakshi("recover", "cancel", "--client", "own-client");
  await school.review();
  await fetch(`${callback}?state=the-state&error=access_denied`);
  const { code, stderr } = await command;
  expect(code).toBe(1);
  expect(stderr).toContain("Nothing changed");
  expect(await school.asked()).toHaveLength(1);
});

it("stops when the deployed site names another account than pakshi.json", async ({
  onTestFinished,
}) => {
  const school = await openSchool(onTestFinished, "b".repeat(32));
  const { code, stderr } = await school.pakshi("recover", "status");
  expect(code).toBe(1);
  expect(stderr).toContain("b".repeat(32));
});

it("refuses a hosted project before asking for account access", async ({ onTestFinished }) => {
  const folder = await openFolder(onTestFinished);
  await writeBuildScript(folder, "");
  await folder.write(
    "pakshi.json",
    JSON.stringify({ origin: "https://console.example", cloud: "school" }),
  );
  const result = await folder.pakshi("recover", "status", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "NotOnCloud" } });
});
