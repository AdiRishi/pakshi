import media from "@pakshi/media-runtime";
import type {
  Change,
  Collection,
  Decision,
  Draft,
  DraftPage,
  DraftQuery,
  Entry,
  Page,
  Query,
  Restore,
  Schedule,
  SiteDeletion,
  SiteWrite,
  Values,
  Write,
} from "@repo/content-contract";
import type { ModuleOperations } from "@repo/content-contract/staff";
import type {
  MediaAsset,
  MediaDeleted,
  MediaStarted,
  MediaUploaded,
} from "@repo/media-contract/site";
import type { Json, JsonObject } from "@repo/protocol";
import { openRelease, type JobMessage } from "@repo/runtime-context";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { assert } from "vitest";

import content from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      IMAGES: ImagesBinding;
    }
  }
}

export type Collections = Readonly<Record<string, Omit<Collection, "publishing">>>;

type InputOf<Operation> = Operation extends { input?: (input: infer Input) => void }
  ? Input
  : never;
type OutputOf<Operation> = Operation extends { output?: infer Output } ? Output : never;

interface Options {
  readonly db?: D1Database;
  /** Lets stored fields disappear, as for a release that has run here before. */
  readonly hides?: boolean;
  readonly locales?: readonly string[];
  readonly defaultLocale?: string;
  /** The settings of the release that visitors see now. */
  readonly live?: JsonObject;
}

const sent: JobMessage[] = [];
export const forgetJobs = () => void sent.splice(0);

/** Opens a release of a site, as its Site Worker, its staff and its queue see it. */
export async function open(
  collections: Collections,
  { db = env.DB, hides = false, locales = ["en", "fr"], defaultLocale = "en", live }: Options = {},
) {
  const send = async (message: JobMessage) => void sent.push(message);
  const options: JsonObject = JSON.parse(
    JSON.stringify({
      locales,
      defaultLocale,
      collections: Object.fromEntries(
        Object.entries(collections).map(([name, entry]) => [name, { publishing: true, ...entry }]),
      ),
    }),
  );
  const release = await Effect.runPromise(
    openRelease({
      db,
      queue: {
        send,
        async sendBatch(messages) {
          for (const { body } of messages) await send(body);
        },
      },
      files: env.FILES,
      images: env.IMAGES,
      limiter: { limit: async () => ({ success: true }) },
      moduleSecret: "one long secret for each environment",
      secrets: {},
      environment: {
        id: "walks",
        siteOrigin: "https://walks.example",
        publicUrl: "https://staff.walks.example/",
        mode: "simulated",
        release: null,
      },
      site: { handlers: [], schedules: [] },
      modules: [
        { module: content, options },
        { module: media, options: {} },
      ],
    }),
  );
  await Effect.runPromise(
    release.prepare({ hides, live: (module) => (module === "content" ? live : undefined) }),
  );
  await Effect.runPromise(release.settle());

  const visit = { waitUntil: () => {}, callSite: null };
  const invoke = async <Result>(module: string, operation: string, input: Json) => {
    const result = await Effect.runPromise(release.invoke({ module, operation, input }, visit));
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return result as Result;
  };
  async function staff<Name extends keyof ModuleOperations>(
    operation: Name,
    input: InputOf<ModuleOperations[Name]>,
    member = "editor",
  ) {
    const found = release.findStaffOperation(`/api/content/${operation}`);
    if (!found?.run) throw new Error("Unknown staff operation.");
    const json: Json = JSON.parse(JSON.stringify(input));
    const result = await Effect.runPromise(
      release.runStaff(found.run(json), {
        ...visit,
        staff: { id: member, email: null, owner: false, permissions: [] },
      }),
    );
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return result as OutputOf<ModuleOperations[Name]>;
  }

  const config = await staff("config", null);
  const shown = (collection: string) => ({
    collection,
    fieldsVersion: config.collections[collection]?.fieldsVersion ?? "",
  });
  const decision = ({ id, locale, version }: Decision) => ({ id, locale, version });
  async function known(change: Promise<Change | { status: "changed" }>): Promise<Change> {
    const result = await change;
    assert(result.status !== "changed", "The editor showed other fields.");
    return result;
  }

  const editor = {
    ...visit,
    staff: { id: "editor", email: null, owner: false, permissions: ["media.private"] },
  };
  /** Calls the library as staff. */
  async function library<Result>(operation: string, input: Json) {
    const found = release.findStaffOperation(`/api/media/${operation}`);
    if (!found?.run) throw new Error("The site has no library.");
    const result = await Effect.runPromise(release.runStaff(found.run(input), editor));
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return result as Result;
  }

  async function uploadFile(file: File, isPrivate = false): Promise<string> {
    const { name, type, size: bytes } = file;
    const details = { name, type, bytes, folder: "walks", alt: "Harbour", private: isPrivate };
    const started = await library<MediaStarted>("start", details);
    const part = release.findStaffOperation("/api/media/part")?.raw;
    assert(started.status === "started" && part);
    const { id } = started;
    const request = new Request(`https://staff/?id=${id}&part=1`, { method: "PUT", body: file });
    const answer = await Effect.runPromise(release.runStaff(part(request), editor));
    const { tag } = await answer.json<{ tag: string }>();
    const saved = await library<MediaUploaded>("finish", { id, parts: [tag] });
    assert(saved.status === "saved");
    return id;
  }
  const upload = () =>
    uploadFile(new File([Uint8Array.fromBase64(png)], "walk.png", { type: "image/png" }));

  /** Downloads the list of a collection, as Studio shows it. */
  async function download(query: Json) {
    const found = release.findStaffOperation("/api/content/export");
    if (!found?.raw) throw new Error("Unknown download.");
    const url = new URL("https://staff.walks.example/");
    url.searchParams.set("query", JSON.stringify(query));
    const file = await Effect.runPromise(
      release.runStaff(found.raw(new Request(url)), {
        ...visit,
        staff: { id: "editor", email: null, owner: false, permissions: [] },
      }),
    );
    return file.text();
  }

  /** Asks the library to delete an image as it is now. */
  async function deleteImage(id: string) {
    const image = await library<MediaAsset | null>("get", { id });
    return library<MediaDeleted>("delete", { id, version: image?.version ?? crypto.randomUUID() });
  }

  return {
    options,
    staff,
    deleteImage,
    download,
    upload,
    uploadFile,
    draft: (collection: string, id: string, locale = "en") =>
      staff("get", { collection, id, locale }),
    drafts: (collection: string, query: DraftQuery) => staff("list", { collection, ...query }),
    history: (collection: string, id: string, locale = "en") =>
      staff("history", { collection, id, locale }),
    save: (collection: string, { id, locale, version, data }: Write, member?: string) =>
      known(
        staff(
          "save",
          { ...shown(collection), locale, data, ...(id && version && { id, version }) },
          member,
        ),
      ),
    publish: (collection: string, input: Decision, member?: string) =>
      known(staff("publish", { ...shown(collection), ...decision(input) }, member)),
    withdraw: (collection: string, input: Decision) =>
      known(staff("withdraw", { ...shown(collection), ...decision(input) })),
    cancel: (collection: string, input: Decision) =>
      known(staff("cancel", { ...shown(collection), ...decision(input) })),
    schedule: (collection: string, { at, ...input }: Schedule, member = "publisher") =>
      known(staff("schedule", { ...shown(collection), ...decision(input), at }, member)),
    restore: (collection: string, { revision, ...input }: Restore) =>
      known(staff("restore", { ...shown(collection), ...decision(input), revision })),
    delete: (collection: string, input: Decision) =>
      staff("delete", { ...shown(collection), ...decision(input) }),
    issuePreview: (collection: string, input: Decision) =>
      staff("preview", { ...shown(collection), ...decision(input) }),
    preview: (token: string) =>
      invoke<Entry | null>("content", "preview", { token, fallback: false }),
    list: (collection: string, query: Query = {}) =>
      invoke<Page>("content", "list", { collection, query }),
    get: (collection: string, id: string, query: Query = {}) =>
      invoke<Entry | null>("content", "get", { collection, id, query }),
    /** What the site's own code can do with drafts. */
    code: {
      drafts: (collection: string, query: DraftQuery) =>
        invoke<DraftPage>("content", "drafts", { collection, ...query }),
      save: (collection: string, input: SiteWrite) =>
        invoke<Change>("content", "save", { collection, ...input }),
      delete: (collection: string, input: Decision) =>
        invoke<SiteDeletion>("content", "delete", { collection, ...decision(input) }),
    },
    shownImages: async (ids: readonly string[]) =>
      (await invoke<{ id: string }[]>("media", "getMany", ids)).map(({ id }) => id),
    readImage: (id: string) =>
      Effect.runPromise(
        release.request("media", new Request(`https://runtime/public/${id}/small`), visit),
      ),
    /** Runs the check that happens every minute, and every job it sends. */
    async minute(allows: (member: string) => boolean = () => true) {
      await Effect.runPromise(release.tick());
      const jobs = sent.splice(0);
      const outcomes = await Promise.all(
        jobs.map((body) =>
          Effect.runPromise(
            release.deliver(
              { body, attempts: 1, dead: false },
              {
                ...visit,
                allows: async (member, permission) =>
                  permission === "content.publish" && allows(member),
              },
            ),
          ),
        ),
      );
      assert(!outcomes.includes(false), "A job failed.");
      return jobs.map(({ module, name }) => `${module}.${name}`);
    },
  };
}
export type Site = Awaited<ReturnType<typeof open>>;

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

export async function saved(change: Promise<Change>): Promise<Draft> {
  const result = await change;
  assert(result.status === "saved", JSON.stringify(result));
  return result.draft;
}

/** Saves a new English entry and publishes it. */
export async function publishNew(site: Site, collection: string, data: Values) {
  const draft = await saved(site.save(collection, { locale: "en", data }));
  return saved(site.publish(collection, draft));
}

type Row = Record<string, string | number | null>;

/** Reports how many rows each query returned and how many D1 read for it. */
export function watch(report: (returned: number, read: number) => void) {
  const seen = <Row>(result: D1Result<Row>) => {
    report(result.results?.length ?? 0, result.meta.rows_read);
    return result;
  };
  const spied = (statement: D1PreparedStatement): D1PreparedStatement => {
    const bind = statement.bind.bind(statement);
    const all = statement.all.bind(statement);
    return Object.assign(statement, {
      bind: (...values: Parameters<typeof bind>) => spied(bind(...values)),
      all: async <Row>() => seen(await all<Row>()),
      raw: async () => seen(await all<Row>()).results.map((row) => Object.values(row)),
    });
  };
  const database: Pick<D1Database, "prepare" | "batch"> = {
    prepare: (query) => spied(env.DB.prepare(query)),
    batch: async <Row>(batch: D1PreparedStatement[]) => (await env.DB.batch<Row>(batch)).map(seen),
  };
  // SAFETY: Drizzle and the migrations only prepare statements and run them in batches.
  return database as D1Database;
}
