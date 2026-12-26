import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { expect, it } from "vitest";

import { host } from "../src/commands/host.ts";

const token = "only-for-the-engine";

const run = (fetch: typeof globalThis.fetch, input = "") =>
  host({ name: "club" }).pipe(
    Effect.provide(Stdio.layerTest({ stdin: Stream.make(new TextEncoder().encode(input)) })),
    Effect.provide(NodeServices.layer),
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromUnknown({ CLOUDFLARE_API_TOKEN: token }),
    ),
    Effect.provideService(FetchHttpClient.Fetch, fetch),
    Effect.runPromise,
  );

it("leaves an unrelated Worker with the engine's name alone", async () => {
  const writes: string[] = [];
  const account = { id: "1".repeat(32) };
  const attempt = run(async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (init?.method !== "GET") writes.push(pathname);
    const result = pathname.endsWith("/zones")
      ? [{ id: "2".repeat(32), name: "club.example", account }]
      : { bindings: [{ name: "TOKEN", type: "secret_text" }] };
    return Response.json({ success: true, errors: [], result });
  });
  await expect(attempt).rejects.toThrow("club-engine is already in use");
  expect(writes).toEqual([]);
});

it("keeps the token out of an error that quotes a request header", async () => {
  const attempt = run(async () =>
    Response.json(
      {
        success: false,
        errors: [{ code: 6003, message: `Invalid request header Authorization: Bearer ${token}` }],
      },
      { status: 400 },
    ),
  );
  await expect(attempt).rejects.toThrow("Invalid request header");
  await expect(attempt).rejects.not.toThrow(token);
});

it("asks for the missing permission on the account token when Cloudflare refuses a request", async () => {
  const attempt = run(async () =>
    Response.json(
      {
        success: false,
        errors: [{ code: 9109, message: "Unauthorized to access requested resource" }],
      },
      { status: 403 },
    ),
  );
  await expect(attempt).rejects.toThrow("Zone: Read");
  await expect(attempt).rejects.not.toThrow("cf auth login");
});

it("rejects a sign-in domain that the website would refuse before creating anything", async () => {
  const writes: string[] = [];
  const attempt = run(async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (init?.method !== "GET") writes.push(pathname);
    if (pathname.endsWith("/zones"))
      return Response.json({
        success: true,
        errors: [],
        result: [{ id: "2".repeat(32), name: "example.org", account: { id: "1".repeat(32) } }],
      });
    return Response.json(
      { success: false, errors: [{ code: 10007, message: "Worker not found" }] },
      { status: 404 },
    );
  }, "example.org\nLake House\nexample.c0m\nada@example.org\nclub\n");
  await expect(attempt).rejects.toThrow("email domains");
  expect(writes).toEqual([]);
});
