import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { accounts, startWithVisitors } from "../visitors.ts";

it("signs visitors in on the site's addresses, and no longer on one that was removed", async () => {
  const club = "https://club.example";
  const { site } = await startWithVisitors({
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    RUN_ID: "addresses",
    MODULE_SECRET: crypto.randomUUID(),
    SITE_ORIGIN: "https://walks.example",
    STAFF_TOKEN: "operator-token",
    MODE: "simulated",
    CONFIG: { modules: accounts },
  });
  const requestCode = async (origin: string) => {
    const request = new Request(origin + "/__pakshi/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "marie@example.com", type: "sign-in" }),
    });
    return (await site.authHandle(request)).status;
  };
  expect(await requestCode("https://walks.example")).toBe(200);
  expect(await requestCode(club)).toBe(403);
  await env.DB.prepare("INSERT INTO runtime_addresses VALUES (?, 0)").bind(club).run();
  expect(await requestCode(club)).toBe(200);
  await env.DB.prepare("DELETE FROM runtime_addresses").run();
  expect(await requestCode(club)).toBe(403);
});
