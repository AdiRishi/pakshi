import { siteverify } from "@repo/module/runtime";
import { expect, it } from "vitest";

const proof = { hostname: "news.site.example", action: "review", token: "proof" };
it("retries a lost reply with the same provider key and no visitor data", async () => {
  const exchanges: URLSearchParams[] = [];
  const outcome = await siteverify("test-secret", proof, async (input, init) => {
    const body = await new Request(input, init).text();
    exchanges.push(new URLSearchParams(body));
    if (exchanges.length === 1) throw new Error("Lost reply");
    return Response.json({ success: true, hostname: "news.site.example", action: "review" });
  });
  expect(outcome).toBe("verified");
  const first = exchanges[0];
  expect.assert(first);
  expect(Object.fromEntries(first)).toEqual({
    secret: "test-secret",
    response: "proof",
    idempotency_key: expect.stringMatching(/^[0-9a-f-]{36}$/u),
  });
  expect(exchanges[1]?.toString()).toBe(first.toString());
});

it.each([
  [{ success: true, hostname: "site.example", action: "review" }, "rejected"],
  [{ success: true, hostname: "news.site.example", action: "other" }, "rejected"],
  [{ success: true, hostname: "news.site.example" }, "rejected"],
  [{ success: false, "error-codes": ["timeout-or-duplicate"] }, "expired"],
  [{ success: false, "error-codes": ["invalid-input-secret"] }, "unavailable"],
  [{ success: "true" }, "unavailable"],
] as const)("classifies %j as %s", async (response, expected) => {
  expect(await siteverify("test-secret", proof, async () => Response.json(response))).toBe(
    expected,
  );
});
it("reports an outage after a bounded retry", async () => {
  const result = await siteverify(
    "test-secret",
    proof,
    async () => new Response(null, { status: 503 }),
  );
  expect(result).toBe("unavailable");
});
