import { makeContent } from "@pakshi/content-runtime";
import { defineRuntimeModule, operation } from "@pakshi/runtime";
import { applyModuleMigrations } from "@repo/migrations";
import type { Extension, RuntimeConfig } from "@repo/module-plan";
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

function start(config: RuntimeConfig) {
  const bindings = {
    CONFIG: config,
    FORM_REPLAY_SECRET: crypto.randomUUID(),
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
  const { site, initialize } = start({ extensions: [module] });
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
  const missing = await start({ extensions: [enabled("first")] }).initialize();
  expect(missing.status).toBe(400);
  expect(await missing.text()).toContain("first requires second");
  const cyclic = await start({ extensions: [enabled("first"), enabled("second")] }).initialize();
  expect(cyclic.status).toBe(400);
  expect(await cyclic.text()).toContain("Circular module dependency");
});

const form = (label: string) =>
  ({
    id: "forms",
    definitions: {
      signup: {
        controls: ["text"],
        required: {},
        initialQuestions: [{ id: "name", label, control: "text" }],
      },
    },
  }) as const;

it("installs only the host's numbered changes after the module's Forms dependency", async () => {
  const report = enabled("signup-report");
  SiteApi.catalogue.install(
    defineRuntimeModule({
      name: report.name,
      version: report.version,
      requires: ["forms"],
      options: Schema.Struct({ greeting: Schema.String }),
      migrations({ dataTable }) {
        const table = dataTable("counts");
        return [
          {
            id: 1,
            statements: [
              `CREATE TABLE ${table} (form TEXT PRIMARY KEY) STRICT`,
              `INSERT INTO ${table} SELECT form FROM forms_revisions`,
            ],
          },
          {
            id: 2,
            statements: [`ALTER TABLE ${table} ADD COLUMN total INTEGER NOT NULL DEFAULT 0`],
          },
        ];
      },
      setup: ({ db, dataTable }) => ({
        site: {
          counts: operation(
            Schema.Null,
            Schema.Array(Schema.Struct({ form: Schema.String, total: Schema.Natural })),
            () =>
              Effect.promise(async () => {
                const rows = await db
                  .prepare(`SELECT form,total FROM ${dataTable("counts")}`)
                  .all<{ form: string; total: number }>();
                return rows.results;
              }),
          ),
        },
      }),
    }),
  );
  const forms = form("Your name");
  const injected = {
    ...report.options,
    migrations: [{ id: 3, statements: ["DELETE FROM forms_revisions"] }],
  };
  const untrusted = start({ forms, extensions: [{ ...report, options: injected }] });
  expect((await untrusted.initialize()).status).toBe(400);

  const { site, initialize } = start({ forms, extensions: [report] });
  expect((await initialize()).status).toBe(200);
  expect((await initialize()).status).toBe(200);
  const request = { name: report.name, version: report.version, input: null };
  await expect(site.invoke({ ...request, method: "migrations" })).rejects.toThrow(
    "The Runtime could not complete the request.",
  );
  expect(await site.invoke({ ...request, method: "counts" })).toEqual([
    { form: "signup", total: 0 },
  ]);
});

it("blocks installation before another owner writes if a module drops its entire history", async () => {
  const earlier = enabled("archive");
  await applyModuleMigrations(env.DB, [
    {
      owner: earlier.name,
      id: 1,
      statements: [
        "CREATE TABLE notices (title TEXT NOT NULL) STRICT",
        "INSERT INTO notices VALUES ('Keep me')",
      ],
    },
  ]);
  install(earlier.name);
  const cleanup = enabled("cleanup");
  SiteApi.catalogue.install(
    defineRuntimeModule({
      name: cleanup.name,
      version: cleanup.version,
      options: Schema.Struct({ greeting: Schema.String }),
      migrations: () => [{ id: 1, statements: ["DELETE FROM notices"] }],
      setup: () => ({ site: {} }),
    }),
  );
  const response = await start({ extensions: [cleanup, earlier] }).initialize();
  expect(response.status).toBe(400);
  expect(await response.text()).toContain("Migration archive:1");
  expect(await env.DB.prepare("SELECT title FROM notices").raw()).toEqual([["Keep me"]]);
});

it("a rejected module cannot reserve collection fields or seed initial form questions", async () => {
  SiteApi.catalogue.install(
    defineRuntimeModule({
      name: "welcome",
      version: "1.0.0",
      options: Schema.Struct({ greeting: Schema.String }),
      setup: ({ db, options, dataTable }) => ({
        site: {},
        initialize: Effect.promise(async () => {
          const table = dataTable("greetings");
          await db.batch([
            db.prepare(
              `CREATE TABLE IF NOT EXISTS ${table} (id INTEGER PRIMARY KEY, title TEXT UNIQUE COLLATE NOCASE)`,
            ),
            db.prepare(`INSERT INTO ${table} VALUES(1,'Bonjour') ON CONFLICT(id) DO NOTHING`),
            db
              .prepare(
                `INSERT INTO ${table} VALUES(2,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title`,
              )
              .bind(options.greeting),
          ]);
        }),
      }),
    }),
  );
  function calendar(type: "number" | "text") {
    return {
      id: "content",
      locales: ["en"],
      defaultLocale: "en",
      collections: { walks: { publishing: true, fields: { distance: { type } } } },
    } as const;
  }
  const initial = start({ extensions: [enabled("welcome")] });
  expect((await initial.initialize()).status).toBe(200);
  const invalid = start({
    extensions: [{ ...enabled("welcome"), options: {} }],
    forms: form("Abandoned"),
  });
  expect((await invalid.initialize()).status).toBe(400);
  const conflicting = start({
    extensions: [{ ...enabled("welcome"), options: { greeting: "bonjour" } }],
    content: calendar("number"),
    forms: form("Abandoned"),
  });
  expect((await conflicting.initialize()).status).toBe(500);
  const fixed = start({
    extensions: [enabled("welcome")],
    content: calendar("text"),
    forms: form("Your name"),
  });
  expect((await fixed.initialize()).status).toBe(200);
  expect(await fixed.site.get("signup")).toMatchObject({ questions: [{ label: "Your name" }] });
});

it("initializes collections before modules that depend on their fields", async () => {
  const content = {
    id: "content",
    locales: ["en"],
    defaultLocale: "en",
    collections: {
      walks: {
        publishing: true,
        fields: { title: { type: "text" }, distance: { type: "number" } },
      },
    },
  } as const;
  SiteApi.catalogue.install(
    defineRuntimeModule({
      name: "trail-count",
      version: "1.0.0",
      requires: ["content"],
      options: Schema.Struct({}),
      setup: ({ db }) => ({
        site: {},
        initialize: Effect.asVoid(
          Effect.promise(() => makeContent(db, content).list("walks", { where: { distance: 5 } })),
        ),
      }),
    }),
  );
  const setup = start({
    content,
    extensions: [{ ...enabled("trail-count"), options: {} }],
  });
  expect((await setup.initialize()).status).toBe(200);
});

it("a failed Content extension cannot publish unrelated signup questions", async () => {
  SiteApi.catalogue.install(
    defineRuntimeModule({
      name: "map",
      version: "1.0.0",
      requires: ["content"],
      options: Schema.Struct({}),
      setup: () => ({ site: {}, initialize: Effect.die(new Error("Map setup failed")) }),
    }),
  );
  const rejected = start({
    content: {
      id: "content",
      locales: ["en"],
      defaultLocale: "en",
      collections: { walks: { publishing: true, fields: { name: { type: "text" } } } },
    },
    extensions: [{ ...enabled("map"), options: {} }],
    forms: form("Abandoned"),
  });
  expect((await rejected.initialize()).status).toBe(500);
  const corrected = start({ forms: form("Your name") });
  expect((await corrected.initialize()).status).toBe(200);
  expect(await corrected.site.get("signup")).toMatchObject({ questions: [{ label: "Your name" }] });
});
