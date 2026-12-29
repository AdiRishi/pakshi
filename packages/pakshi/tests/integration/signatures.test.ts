import { createHmac } from "node:crypto";

import { defineSite } from "pakshi";
import { expect, it } from "vitest";

import { inHandlers, openSite } from "../support/site-worker.ts";

const site = defineSite({
  name: "School",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {},
  secrets: ["GITHUB_KEY", "CURRENT", "PREVIOUS"],
});

inHandlers(() => {
  site.webhook("issues", {
    signedWith: { as: "github", secret: "GITHUB_KEY" },
    run: () => {},
  });
  site.webhook("payments", {
    signedWith: { as: "stripe", secret: ["CURRENT", "PREVIOUS"] },
    run: () => {},
  });
});

it("accepts GitHub's published example only with the original body and whole secret", async () => {
  const { open } = openSite(site, {
    secrets: { GITHUB_KEY: "It's a Secret to Everybody" },
  });
  const send = async (body: string, signature: string) =>
    (
      await open("/pakshi/hooks/issues", {
        method: "POST",
        body,
        headers: { "X-GitHub-Delivery": "issue-42", "X-Hub-Signature-256": `sha256=${signature}` },
      })
    ).status;
  const text = "Hello, World!";
  const signature = "757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";
  expect(await send(text, signature)).toBe(204);
  expect(await send("Hello", signature)).toBe(400);
  expect(await send(text, createHmac("sha256", "a").update(text).digest("hex"))).toBe(400);
});

it("accepts either Stripe key during rotation and refuses a stale delivery", async () => {
  const secrets = { CURRENT: "whsec_new", PREVIOUS: "whsec_old" };
  const { open } = openSite(site, { secrets });
  const body = '{"id":"evt_1"}';
  const now = Math.floor(Date.now() / 1000);
  const send = async (key: string, at: number) => {
    const signature = createHmac("sha256", key).update(`${at}.${body}`).digest("hex");
    const headers = { "Stripe-Signature": `t=${at},v1=${"0".repeat(64)},v1=${signature}` };
    return (await open("/pakshi/hooks/payments", { method: "POST", headers, body })).status;
  };
  expect(await send(secrets.PREVIOUS, now)).toBe(204);
  expect(await send(secrets.CURRENT, now)).toBe(204);
  expect(await send("whsec_unrelated", now)).toBe(400);
  expect(await send(secrets.PREVIOUS, now - 360)).toBe(400);
});
