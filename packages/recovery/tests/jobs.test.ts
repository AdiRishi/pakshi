import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { D1Database } from "@cloudflare/workers-types";
import { Database, defineJob, defineModule, Jobs, operation, type Json } from "@pakshi/runtime";
import { createBackup, restoreBackup } from "@repo/recovery-kit";
import { openRelease } from "@repo/runtime-context";
import { Effect, Schema } from "effect";

import { loadCopy, localSource, siteBuild, twoDatabases } from "./database.ts";

const Remind = defineJob("remind", Schema.Struct({ walk: Schema.String }));

const walks = defineModule({
  name: "walks",
  options: Schema.Struct({}),
  make: Effect.fnUntraced(function* () {
    const { batch } = yield* Database;
    const jobs = yield* Jobs;
    return {
      site: {
        remind: operation(
          Schema.Struct({ walk: Schema.String, at: Schema.DateFromString }),
          Schema.Null,
          Effect.fnUntraced(function* ({ walk, at }) {
            yield* batch([yield* jobs.save(Remind, { walk }, { key: walk, at })]);
            return null;
          }),
        ),
      },
    };
  }),
});

function open(db: D1Database, sent: Json[] = []) {
  const unused = () => assert.fail("This site keeps no files.");
  return Effect.runPromise(
    openRelease({
      db,
      files: { put: unused, get: unused, delete: unused },
      limiter: { limit: async () => ({ success: true }) },
      images: { input: () => assert.fail("This site shows no images.") },
      moduleSecret: "one long secret for each environment",
      secrets: {},
      queue: {
        async send() {},
        async sendBatch(messages) {
          sent.push(...messages.map(({ body }) => body.payload));
        },
      },
      environment: {
        id: "walks",
        siteOrigin: "",
        publicUrl: "https://staff.example/",
        mode: "live",
        preview: false,
        release: null,
      },
      site: { handlers: [], schedules: [] },
      modules: [{ module: walks, options: {} }],
    }),
  );
}

await test("a job saved for later still runs at its time from a restored database", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: new Date("2027-03-06T09:00:00.000Z") });
  using root = mkdtempDisposableSync(join(tmpdir(), "jobs-"));
  const { DB, RESTORED } = await twoDatabases(context);
  const original = await open(DB);
  await Effect.runPromise(original.prepare({ hides: false }));
  await Effect.runPromise(
    original.invoke(
      {
        module: "walks",
        operation: "remind",
        input: { walk: "harbour", at: "2027-03-06T18:00:00.000Z" },
      },
      { waitUntil: () => {}, callSite: null },
    ),
  );
  const archive = join(root.path, "archive");
  const directory = join(root.path, "inspection");
  await createBackup({
    directory: archive,
    build: siteBuild({ modules: [{ id: "walks", runtime: "./walks.ts", options: {} }] }),
    identity: {
      host: "standalone",
      environment: "production",
      project: "walks",
      databaseId: "walks-db",
      deployment: 1,
      runtimeVersion: "walks-1",
    },
    source: localSource(DB),
  });
  await restoreBackup({ archive, directory });
  await loadCopy(join(directory, "database.sqlite"), RESTORED);

  const sent: Json[] = [];
  const restored = await open(RESTORED, sent);
  await Effect.runPromise(restored.tick());
  assert.deepEqual(sent, []);
  context.mock.timers.setTime(Date.parse("2027-03-06T18:00:00.000Z"));
  await Effect.runPromise(restored.tick());
  assert.deepEqual(sent, [{ walk: "harbour" }]);
});
