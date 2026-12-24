import email from "@pakshi/email-runtime";
import type { Json } from "@repo/protocol";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { assert, beforeAll, expect, it } from "vitest";

import Runtime, { install } from "../../src/index.ts";
import { memoryQueue, setUp } from "../client.ts";

beforeAll(() => install(email));

const origin = "https://studio.example";
const address = "lee@example.com";

/** A site with the Email module and one member of staff. */
async function site(MODE?: "simulated") {
  const sent: string[] = [];
  Object.assign(env, {
    EMAIL: {
      async send({ to, text }: { to: string[]; text: string }) {
        sent.push(`${String(to)}: ${text}`);
        return { messageId: "1" };
      },
    },
  });
  const bindings = {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    MODULE_SECRET: "one long secret for each environment",
    JOBS: memoryQueue().queue,
    RUN_ID: "clinic",
    CONFIG: { modules: [{ id: "email", runtime: "@pakshi/email-runtime", options: {} }] },
    SITE_ORIGIN: "https://clinic.example",
    STAFF_PROJECT: "clinic",
    STAFF_ORIGIN: origin,
    STAFF_TOKEN: "operator",
    STAFF_SECRET: crypto.randomUUID(),
    PAKSHI_EMAIL_FROM: "desk@clinic.example",
    ...(MODE && { MODE }),
  };
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  await setUp(runtime, bindings);
  const send = (path: string, body: Json | null, headers: Record<string, string>) =>
    runtime.fetch(
      new Request(origin + path, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", ...headers },
        body: body === null ? null : JSON.stringify(body),
      }),
    );
  const browser = { Origin: origin };
  const invited = await send(
    "/bootstrap",
    { email: address },
    { Authorization: "Bearer operator" },
  );
  const { token } = await invited.json<{ token: string }>();
  const member = { token, name: "Lee", password: "walking along the river" };
  assert((await send("/invitations/accept", member, browser)).ok);
  return {
    sent,
    accounts: async () => (await send("/accounts", null, {})).json(),
    forgot: async () => {
      const input = { email: address, locale: "en" };
      const { status } = await send("/password-resets/request", input, browser);
      await waitOnExecutionContext(context);
      return status;
    },
  };
}

it("sends a member's reset link with the site's own Email module", async () => {
  const { accounts, forgot, sent } = await site();
  expect(await accounts()).toEqual({ host: "site", recovery: true });
  expect(await forgot()).toBe(204);
  expect(sent).toEqual([
    expect.stringMatching(
      /^lee@example\.com: [^]*https:\/\/studio\.example\/studio\/\?access#reset=/u,
    ),
  ]);
});

it("promises no link on a test site, which only simulates email", async () => {
  const { accounts, forgot, sent } = await site("simulated");
  expect(await accounts()).toEqual({ host: "site", recovery: false });
  expect(await forgot()).toBe(409);
  expect(sent).toEqual([]);
});
