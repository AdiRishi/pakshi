import "./offline.ts";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { sealBuild, type ReleaseBuild } from "@repo/release-format";
import { sharedPackages } from "@repo/runtime-assembly";
import * as Schema from "effect/Schema";
import { build } from "esbuild";

export const target = { accountId: "a".repeat(32), name: "walks" };

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(import.meta.resolve("@repo/runtime-worker"))],
  bundle: true,
  platform: "neutral",
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker"],
  format: "esm",
  external: ["cloudflare:*", "node:*", ...sharedPackages],
  write: false,
});
export const bundle = { ...target, runtimeSource: outputFiles[0]?.text ?? "" };

const pages = (page: string) => `import { WorkerEntrypoint } from "cloudflare:workers";
export default class Site extends WorkerEntrypoint {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/__pakshi/auth/")) return this.env.PAKSHI.request("auth", request);
    if (pathname.startsWith("/call/")) {
      const [, , module, operation] = pathname.split("/");
      const credentials = {
        cookie: request.headers.get("cookie") ?? undefined,
        guest: request.headers.get("x-guest") ?? undefined,
      };
      const input = await request.json();
      return Response.json(await this.env.PAKSHI.invoke({ module, operation, input, credentials }));
    }
    if (pathname === "/api/ready")
      return new Response(this.env.PAKSHI_BUILD_ID + ":" + (await (await this.env.PAKSHI.fetch("http://runtime/ready")).text()));
    if (pathname.startsWith("/setting/"))
      return new Response(this.env["PAKSHI_SITE_" + pathname.split("/")[2]] ?? "none");
    if (pathname === "/release") return new Response(this.env.PAKSHI_RELEASE);
    return new Response(${JSON.stringify(page)});
  }
  async pakshi() {
    return null;
  }
}`;

export function seal(
  page: string,
  config: ReleaseBuild["config"],
  extra: Partial<
    Pick<ReleaseBuild, "assets" | "settings" | "source" | "workerFirst" | "workflows">
  > = {},
) {
  const file = (path: string, text = page) => ({ path, bytes: Buffer.from(text) });
  return sealBuild({
    config,
    compatibilityDate: "2026-12-01",
    mainModule: "index.js",
    modules: [file("index.js", pages(page))],
    assets: [file(`assets/${page}-Xb6x2vDt.js`, `console.log("${page}")`), ...(extra.assets ?? [])],
    source: [
      ...["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts", "src/index.ts"].map(
        (path) => file(path),
      ),
      ...(extra.source ?? []),
    ],
    ...(extra.workerFirst && { workerFirst: extra.workerFirst }),
    ...(extra.workflows && { workflows: extra.workflows }),
    ...(extra.settings && { settings: extra.settings }),
  });
}

/** Forms as a build declares it, with one form named "walk". */
export const forms = (options: { notify?: string; more?: string[] } = {}) => {
  const { more = [], ...destinations } = options;
  const form = { controls: ["text"], required: {}, initialQuestions: [] };
  return {
    id: "forms",
    runtime: "@pakshi/forms-runtime",
    options: {
      definitions: Object.fromEntries(["walk", ...more].map((name) => [name, form])),
      ...destinations,
    },
  };
};

/** Content as a build declares it. */
export const calendar = (collections: Schema.JsonObject, locales = ["en"]) => ({
  id: "content",
  runtime: "@pakshi/content-runtime",
  options: { defaultLocale: "en", locales, collections },
});

export const media = { id: "media", runtime: "@pakshi/media-runtime", options: {} };

export const email = { id: "email", runtime: "@pakshi/email-runtime", options: {} };
/** For a site whose visitors sign in. */
export const members = {
  modules: [{ id: "auth", runtime: "@pakshi/auth-runtime", options: {} }, email],
};

/** The Data module as a build declares it. */
export function records(
  collections: Record<
    string,
    {
      fields: Record<string, { type: string; key?: string; label?: string }>;
      unique?: readonly (readonly string[])[];
    }
  >,
) {
  return {
    id: "data",
    runtime: "@pakshi/data-runtime",
    options: { collections, published: [] },
  };
}

/** Writes a module that someone outside Pakshi maintains into the project. */
export function writeSeats(option = "capacity", migrations = 1) {
  writeFileSync(
    "seats.ts",
    `import { defineModule, operation, staffOperation } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
export default defineModule({
  name: "seats",
  options: Schema.Struct({ ${option}: Schema.Int }),
  permissions: { manage: { label: "Manage seats" } },
  migrations: ${JSON.stringify(
    Array.from({ length: migrations }, (_, step) => [
      `CREATE TABLE seats_step_${step} (id TEXT PRIMARY KEY) STRICT`,
    ]),
  )},
  make: ({ ${option} }) => Effect.succeed({
    site: { free: operation(Schema.Null, Schema.Int, () => Effect.succeed(${option})) },
    staff: {
      total: staffOperation({
        permission: "manage",
        input: Schema.Null,
        output: Schema.Int,
        run: () => Effect.succeed(${option}),
      }),
    },
  }),
});`,
  );
}

export const seats = (capacity: number) => ({
  id: "seats",
  runtime: "./seats.ts",
  options: { capacity },
});

/** Reads PAKSHI_LOCKER_KEY and an older key, and tries a key that the operator gives. */
export function writeLocker(runtimeOnlySettings = true) {
  writeFileSync(
    "locker.ts",
    `import { defineModule, Environment, InvalidRelease, operation, Secrets } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
export default defineModule({
  name: "locker",
  options: Schema.Struct({}),
  runtimeOnlySettings: ${runtimeOnlySettings},
  make: Effect.fnUntraced(function* () {
    const { mode } = yield* Environment;
    const { get, find } = yield* Secrets;
    const live = mode === "live";
    const key = live ? yield* get("KEY", Schema.NonEmptyString, "the key of the locker") : "test";
    const old = live ? yield* find("OLD_KEY", Schema.NonEmptyString, "the old key") : null;
    return {
      site: { read: operation(Schema.Null, Schema.Json, () => Effect.succeed([key, old])) },
      prepare: ({ given }) =>
        given?.includes("PAKSHI_LOCKER_KEY") && key === "bent"
          ? Effect.fail(new InvalidRelease({ message: "The locker does not open." }))
          : Effect.succeed(Effect.void),
    };
  }),
});`,
  );
}
export const locker = { id: "locker", runtime: "./locker.ts", options: {} };

/** A module that shows the address it would put in an email. */
export function writeAddress() {
  writeFileSync(
    "address.ts",
    `import { defineModule, Environment, staffOperation } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
export default defineModule({
  name: "address",
  options: Schema.Struct({}),
  permissions: { read: { label: "Read" } },
  make: Effect.fnUntraced(function* () {
    const { siteOrigin } = yield* Environment;
    const show = staffOperation({
      permission: "read",
      input: Schema.Null,
      output: Schema.String,
      run: () => Effect.succeed(siteOrigin),
    });
    return { staff: { show } };
  }),
});`,
  );
}

export const address = { id: "address", runtime: "./address.ts", options: {} };

/** A module with one setting, PAKSHI_VAULT_TOKEN. It asks the operator to renew "key-expired". */
export function writeVault() {
  writeFileSync(
    "vault.ts",
    `import { defineModule, Environment, operation, Secrets } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
const Token = Schema.String.check(Schema.isPattern(/^key-/u));
export default defineModule({
  name: "vault",
  options: Schema.Struct({}),
  make: Effect.fnUntraced(function* () {
    const { mode } = yield* Environment;
    const token = mode === "simulated"
      ? "test"
      : yield* (yield* Secrets).get("TOKEN", Token, "a token that starts with key-");
    const renew = { for: "operator", message: "Renew PAKSHI_VAULT_TOKEN." };
    return {
      site: { read: operation(Schema.Null, Schema.String, () => Effect.succeed(token)) },
      health: Effect.succeed(token === "key-expired" ? [renew] : []),
    };
  }),
});`,
  );
}

export const vault = { id: "vault", runtime: "./vault.ts", options: {} };

/**
 * Runs `work` in place of the first request to this path, and passes on what it returns. If it
 * fails, the client only sees a lost request and sends another, so await the returned function.
 */
export function instead(
  context: TestContext,
  path: string,
  work: (send: () => Promise<Response>) => Promise<Response>,
) {
  const send = globalThis.fetch;
  let answer: Promise<Response> | undefined;
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (answer || pathname !== path) return send(input, init);
    answer = work(() => send(input, init));
    return answer;
  }) satisfies typeof fetch);
  return async () => {
    assert.ok(answer, `Nothing sent a request to ${path}.`);
    await answer;
  };
}

/** Waits for a deployment and says how it ended. */
export const outcome = (deployment: Promise<unknown>) =>
  deployment.then(() => "The deployment finished.", String);

/** What the lease looks like after a deployment has slept for more than a minute. */
export const expireLease =
  "UPDATE alchemy SET body = json_set(body, '$.expiresAt', 1) WHERE key LIKE '%__lease__.json'";
