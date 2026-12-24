import { Media } from "@pakshi/media-service";
import { Database, defineModule, operation } from "@pakshi/runtime";
import type { MediaAsset, MediaPage, MediaUploaded, MediaView } from "@repo/media-contract";
import type { ModuleOperations } from "@repo/media-contract/staff";
import type { Json } from "@repo/protocol";
import { openRelease, type JobMessage } from "@repo/runtime-context";
import { env } from "cloudflare:workers";
import { and, eq, exists } from "drizzle-orm";
import { integer, sqliteTable, text, type SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import media from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      IMAGES: ImagesBinding;
    }
  }
}

const pinned = sqliteTable("posters_pinned", {
  image: text("image").notNull(),
  /** Not hanging yet, so nobody outside may see it. */
  planned: integer("planned", { mode: "boolean" }).notNull(),
});

/** Another module, whose posters make an image public for as long as they hang. */
const posters = defineModule({
  name: "posters",
  options: Schema.Struct({}),
  needs: [Media],
  migrations: [
    ["CREATE TABLE posters_pinned (image TEXT NOT NULL, planned INTEGER NOT NULL) STRICT"],
  ],
  make: Effect.fnUntraced(function* () {
    const { db, run } = yield* Database;
    const media = yield* Media;
    const holds = (image: SQLiteColumn, planned: boolean) =>
      exists(
        db
          .select({ image: pinned.image })
          .from(pinned)
          .where(and(eq(pinned.image, image), eq(pinned.planned, planned))),
      );
    media.uses({
      public: (image) => holds(image, false),
      needed: (image) => holds(image, true),
      find: () =>
        Effect.succeed([{ label: "Posters", title: "Regatta", open: "/posters/regatta" }]),
    });
    const pin = (planned: boolean) =>
      operation(Schema.String, Schema.Null, (image) =>
        Effect.as(run(db.insert(pinned).values({ image, planned })), null),
      );
    return {
      site: {
        pin: pin(false),
        plan: pin(true),
        unpin: operation(Schema.String, Schema.Null, (image) =>
          Effect.as(run(db.delete(pinned).where(eq(pinned.image, image))), null),
        ),
      },
    };
  }),
});

type InputOf<Operation> = Operation extends { input?: (input: infer Input) => void }
  ? Input
  : never;
type OutputOf<Operation> = Operation extends { output?: infer Output } ? Output : never;

/** Opens a site with an image library, as its Site Worker and staff see it. */
export async function open(images: ImagesBinding = env.IMAGES) {
  const unused = async () => {
    throw new Error("These tests send no jobs.");
  };
  const release = await Effect.runPromise(
    openRelease({
      db: env.DB,
      queue: { send: unused, sendBatch: unused },
      files: env.FILES,
      images,
      limiter: { limit: unused },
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
        { module: posters, options: {} },
        { module: media, options: {} },
      ],
    }),
  );
  await Effect.runPromise(release.prepare({ hides: false }));
  const visit = { waitUntil: () => {}, callSite: null };
  const member = { ...visit, staff: { id: "priya", email: null, owner: false, permissions: [] } };

  const invoke = async <Result>(module: string, operation: string, input: Json) => {
    const result = await Effect.runPromise(release.invoke({ module, operation, input }, visit));
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return result as Result;
  };
  async function staff<Name extends keyof ModuleOperations>(
    operation: Name,
    input: InputOf<ModuleOperations[Name]>,
  ) {
    const found = release.findStaffOperation(`/api/media/${operation}`);
    if (!found?.run) throw new Error("Unknown staff operation.");
    const result = await Effect.runPromise(release.runStaff(found.run({ ...input }), member));
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return result as OutputOf<ModuleOperations[Name]>;
  }
  async function request(name: "upload" | "file", url: string, init?: RequestInit) {
    const found = release.findStaffOperation(`/api/media/${name}`);
    if (!found?.raw) throw new Error("Unknown staff request.");
    return Effect.runPromise(release.runStaff(found.raw(new Request(url, init)), member));
  }

  async function add(original: File, folder = "", alt = ""): Promise<MediaUploaded> {
    const body = new FormData();
    for (const [name, part] of Object.entries({ original, folder, alt })) body.set(name, part);
    const url = "https://staff/api/media/upload";
    const response = await request("upload", url, { method: "POST", body });
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  }
  /** Uploads an image that the library accepts. */
  async function upload(original: File, folder?: string, alt?: string): Promise<MediaAsset> {
    const result = await add(original, folder, alt);
    if (result.status === "refused") throw new Error(result.reason);
    return result.image;
  }

  async function runSchedule(name: string) {
    const body: JobMessage = {
      id: crypto.randomUUID(),
      module: "media",
      name: "schedule:" + name,
      payload: { scheduledAt: new Date().toISOString(), manual: false },
    };
    const job = { body, attempts: 1, dead: false };
    if (!(await Effect.runPromise(release.deliver(job, visit)))) throw new Error("It failed.");
  }

  return {
    staff,
    add,
    upload,
    runSchedule,
    permissionsOf: (name: string) =>
      release.findStaffOperation("/api/media/" + name)?.permissions ?? [],
    library: (query: InputOf<ModuleOperations["list"]> = {}): Promise<MediaPage> =>
      staff("list", query),
    file: (id: string, size: string) =>
      request(
        "file",
        `https://staff/api/media/file?${new URLSearchParams({ id, size }).toString()}`,
      ),
    getMany: (ids: readonly string[]) => invoke<readonly MediaView[]>("media", "getMany", ids),
    read: (id: string, size: string, headers: HeadersInit = {}) =>
      Effect.runPromise(
        release.request("media", new Request(`https://runtime/${id}/${size}`, { headers }), visit),
      ),
    pin: (id: string) => invoke("posters", "pin", id),
    plan: (id: string) => invoke("posters", "plan", id),
    unpin: (id: string) => invoke("posters", "unpin", id),
  };
}
