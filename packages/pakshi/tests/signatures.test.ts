import { createHmac } from "node:crypto";

import { expect, it } from "vitest";

import { isSigned } from "../src/handlers/signatures.ts";

const now = new Date("2027-03-04T09:00:00Z");
const at = now.getTime() / 1000;
const text = '{"id":"evt_1"}';
const bytesOf = (body: string) => new TextEncoder().encode(body);
const byStripe = (...signatures: readonly string[]) => ({
  headers: new Headers({ "Stripe-Signature": [`t=${at}`, ...signatures].join(",v1=") }),
  bytes: bytesOf(text),
});
const signature = (secret: string) =>
  createHmac("sha256", secret).update(`${at}.${text}`).digest("hex");

it("knows a message that GitHub signed, by the example in GitHub's documentation", async () => {
  const headers = new Headers({
    "X-Hub-Signature-256":
      "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
  });
  const bytes = bytesOf("Hello, World!");
  const secret = "It's a Secret to Everybody";
  expect(await isSigned("github", [secret], { headers, bytes }, now)).toBe(true);
  expect(await isSigned("github", [secret], { headers, bytes: bytesOf("Hello") }, now)).toBe(false);
  // A word of the secret isn't the secret.
  const byWord = createHmac("sha256", "a").update(bytes).digest("hex");
  const forged = new Headers({ "X-Hub-Signature-256": `sha256=${byWord}` });
  expect(await isSigned("github", [secret], { headers: forged, bytes }, now)).toBe(false);
});

it("takes one of a few signatures by either secret, and not after five minutes", async () => {
  const wrong = "0".repeat(64);
  const secrets = ["whsec_new", "whsec_old"];
  const message = byStripe(wrong, signature("whsec_old"));
  expect(await isSigned("stripe", secrets, message, now)).toBe(true);
  expect(await isSigned("stripe", ["whsec_new"], message, now)).toBe(false);
  const later = new Date(now.getTime() + 6 * 60_000);
  expect(await isSigned("stripe", secrets, message, later)).toBe(false);
  const many = byStripe(...Array.from({ length: 1000 }, () => wrong), signature("whsec_old"));
  expect(await isSigned("stripe", secrets, many, now)).toBe(false);
});
