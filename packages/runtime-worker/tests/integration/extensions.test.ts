import { defineRuntimeModule, operation } from "@pakshi/runtime";
import type { Extension } from "@repo/module-plan";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

function install(name: string, requires: string[] = []) {
  SiteApi.catalogue.install(
    defineRuntimeModule({
      name,
      version: "1.0.0",
      options: Schema.Struct({ greeting: Schema.String }),
      requires,
      setup: ({ options }) => ({
        site: {
          greet: operation(
            Schema.Struct({ name: Schema.NonEmptyString }),
            Schema.String,
            (input, { guestId }) =>
              Effect.succeed(guestId ? options.greeting + input.name : "Guest required"),
          ),
        },
      }),
    }),
  );
}

function enabled(name: string): Extension {
  return { id: "extension", name, version: "1.0.0", options: { greeting: "Hello " } };
}

function start(first: Extension, ...more: Extension[]) {
  const bindings = {
    CONFIG: { extensions: [first, ...more] as const },
    DB: env.DB,
    RUN_ID: "test",
    MODE: "simulated",
    STAFF_TOKEN: "private",
  };
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  return {
    site: new SiteApi(context, bindings),
    initialize: () =>
      runtime.fetch(
        new Request("https://staff/initialize", {
          method: "POST",
          headers: { Authorization: "Bearer private" },
        }),
      ),
  };
}

it("allows only the configured version's declared methods and verified guest", async () => {
  const module = enabled("greeter");
  install(module.name);
  const { site, initialize } = start(module);
  expect((await initialize()).status).toBe(200);
  const request = {
    name: module.name,
    version: module.version,
    method: "greet",
    input: { name: "Kim" },
    guest: await site.guest(),
  };
  expect(await site.invoke(request)).toBe("Hello Kim");
  expect(await site.invoke({ ...request, guest: crypto.randomUUID() })).toBe("Guest required");
  for (const change of [
    { version: "1.1.0" },
    { method: "constructor" },
    { method: "initialize" },
    { input: { name: "Kim", guestId: "invented" } },
  ]) {
    await expect(site.invoke({ ...request, ...change })).rejects.toThrow(
      "The Runtime could not complete the request.",
    );
  }
});

it("rejects missing requirements and cycles at initialization", async () => {
  install("first", ["second"]);
  install("second", ["first"]);
  const missing = await start(enabled("first")).initialize();
  expect(missing.status).toBe(400);
  expect(await missing.text()).toContain("first requires second");
  const cyclic = await start(enabled("first"), enabled("second")).initialize();
  expect(cyclic.status).toBe(400);
  expect(await cyclic.text()).toContain("Circular module dependency");
});
