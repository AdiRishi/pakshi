import { Accounts, CurrentAccount } from "@repo/accounts";
import { deleteEntry, publish, saveDraft, unpublish } from "@repo/data";
import type { Row } from "@repo/data/contract";
import { dataLayer, dataModule } from "@repo/data/runtime";
import type { FieldDefinition, Fields, SiteDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Email } from "@repo/email";
import { filesLayer, filesModule } from "@repo/files/runtime";
import { Database, Refusal } from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import {
  followChanges,
  SearchIndex,
  searchLayer,
  searchModule,
  type Meaning,
} from "../src/runtime.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      SEARCH: D1Database;
      FILES: R2Bucket;
      IMAGES: ImagesBinding;
    }
  }
}

export const text: FieldDefinition = { kind: "text" };

export const siteOf = (
  collections: { readonly [name: string]: Fields },
  options: Partial<SiteDefinition> = {},
): SiteDefinition => ({
  format: 4,
  name: "An archive",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: Object.fromEntries(
    Object.entries(collections).map(([name, fields]) => [name, { made: "content", fields }]),
  ),
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  ...options,
});

const Found = Schema.Struct({
  ok: Schema.Array(
    Schema.Struct({
      collection: Schema.String,
      language: Schema.String,
      entry: Schema.Record(Schema.String, Schema.Json),
      passage: Schema.Struct({
        text: Schema.NullOr(Schema.String),
        field: Schema.String,
        at: Schema.NullOr(Schema.Finite),
      }),
    }),
  ),
});
const readFound = Schema.decodeUnknownSync(Found);

interface Asked {
  readonly in?: readonly string[];
  readonly limit?: number;
  readonly languages?: readonly string[];
}

/** Nobody signs in on this site, and it sends no emails. */
const nobody = Layer.mergeAll(
  Layer.effect(
    CurrentAccount,
    Effect.map(Database, ({ sql }) => ({
      id: Effect.succeed(null),
      require: Effect.fail(new Refusal({ code: "signed_out", message: "Nobody is signed in." })),
      query: Effect.succeed(sql<object>`SELECT NULL AS account_id`),
    })),
  ),
  Layer.effect(
    Accounts,
    Effect.map(Database, ({ sql }) => ({
      describe: () => Effect.succeed(new Map()),
      findByEmail: () => Effect.succeed(null),
      exists: () => sql<object>`SELECT 1`,
    })),
  ),
  Layer.succeed(Email, {
    send: () => Effect.die(new Error("This site sends no emails.")),
    sendToStaff: () => Effect.die(new Error("This site sends no emails.")),
  }),
);

/** A site with the real data and files modules, which finds what its content says. */
export async function openSite(first: SiteDefinition, meaning: Meaning) {
  const site = await openModules({
    definition: first,
    modules: [filesModule, dataModule, searchModule],
    layer: searchLayer.pipe(
      Layer.provideMerge(dataLayer),
      Layer.provideMerge(Layer.mergeAll(followChanges, nobody)),
      Layer.provideMerge(SearchIndex.layer(env.SEARCH, meaning)),
      Layer.provideMerge(
        filesLayer({ bucket: env.FILES, images: env.IMAGES, secret: Redacted.make("secret") }),
      ),
    ),
    twice: true,
    // The queue gives it up. The index finds out every hour what it missed.
    onFailedJob: () => undefined,
  });
  const { during, work, settle } = site;

  const follow = (definition: SiteDefinition) =>
    during(searchModule.whenLive?.(definition) ?? Effect.void);
  await follow(first);

  const ask = async (call: string, input: { readonly [name: string]: Json }, asked: Asked) => {
    const { in: collections = null, limit = 10 } = asked;
    return readFound(await site.ask(call, { ...input, in: collections, limit })).ok;
  };

  let entries = 0;
  return {
    release: async (definition: SiteDefinition) => {
      await site.release(definition);
      await follow(definition);
    },
    /** Writes an entry and publishes it. A `File` stands for an upload. */
    async publish(
      collection: string,
      values: { readonly [field: string]: Json | File },
      { id = `entry-${(entries += 1)}`, language = "en" } = {},
    ) {
      const files = Object.values(values).filter((value) => value instanceof File);
      const row: Row = Object.fromEntries(
        Object.entries(values).map(([name, value]) => [
          name,
          value instanceof File ? { $file: files.indexOf(value) } : value,
        ]),
      );
      const name = { collection, id };
      const revision = await during(currentRevision(id));
      const saved = await during(saveDraft({ ...name, language, values: row, revision }), {
        files,
      });
      await during(publish({ ...name, languages: [language], revision: saved.revision }));
      return id;
    },
    unpublish: (collection: string, id: string) =>
      during(unpublish({ collection, id, languages: ["en"] })),
    delete: (collection: string, id: string) =>
      during(
        Effect.flatMap(currentRevision(id), (revision) =>
          deleteEntry({ collection, id, revision: revision ?? "" }),
        ),
      ),
    settle,
    work,
    /** What the clock starts every hour. */
    async checkHourly() {
      for (const { job, payload } of searchModule.schedules?.(first) ?? [])
        await site.runJob(job, { ...payload });
    },
    /** What the clock starts every night to forget old releases. */
    tidy: () => site.runJob("data.tidy", {}),
    /** What the word index holds, whether somebody can find it or not. */
    passages: async () => (await env.SEARCH.prepare("SELECT text FROM passages").all()).results,
    find: (words: string, asked: Asked = {}) =>
      ask("search.find", { words, languages: asked.languages ?? null }, asked),
    like: (collection: string, id: string, asked: Asked = {}) =>
      ask("search.like", { entry: { [collection]: id }, language: null }, asked),
  };
}

const currentRevision = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [entry] = yield* sql<{
    revision: string;
  }>`SELECT revision FROM pakshi_entries WHERE id = ${id}`;
  return entry?.revision ?? null;
});
