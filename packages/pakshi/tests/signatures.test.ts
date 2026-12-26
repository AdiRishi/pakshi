import { createHmac } from "node:crypto";

import { expect, it } from "vitest";

import { isSigned } from "../src/handlers/signatures.ts";

const now = new Date("2027-03-04T09:00:00Z");
const text = '{"id":"evt_1"}';

it("knows a message that GitHub signed, by the example in GitHub's documentation", async () => {
  const headers = new Headers({
    "X-Hub-Signature-256":
      "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
  });
  const secret = "It's a Secret to Everybody";
  expect(await isSigned("github", secret, { headers, text: "Hello, World!" }, now)).toBe(true);
  expect(await isSigned("github", secret, { headers, text: "Hello, World?" }, now)).toBe(false);
});

it("takes one of several signatures of Stripe, and not after five minutes", async () => {
  const at = now.getTime() / 1000;
  const v1 = createHmac("sha256", "whsec_new").update(`${at}.${text}`).digest("hex");
  const headers = new Headers({ "Stripe-Signature": `t=${at},v1=${"0".repeat(64)},v1=${v1}` });
  const message = { headers, text };
  expect(await isSigned("stripe", "whsec_old whsec_new", message, now)).toBe(true);
  expect(await isSigned("stripe", "whsec_old", message, now)).toBe(false);
  const later = new Date(now.getTime() + 6 * 60_000);
  expect(await isSigned("stripe", "whsec_new", message, later)).toBe(false);
});

it("takes a signature in Base64 under the sender's own header", async () => {
  const signature = createHmac("sha256", "key").update(text).digest("base64");
  const as = { header: "X-Shopify-Hmac-Sha256", hmac: "sha256" } as const;
  const headers = new Headers({ "X-Shopify-Hmac-Sha256": signature });
  expect(await isSigned(as, "key", { headers, text }, now)).toBe(true);
  expect(await isSigned(as, "key", { headers: new Headers(), text }, now)).toBe(false);
});
