import type { CommitResult, DataCollection, Operation } from "@repo/data-contract";
import type { Json } from "@repo/protocol";
import { openRelease } from "@repo/runtime-context";
import type { StudioEntry } from "@repo/studio-contract/site";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";

import data from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      IMAGES: ImagesBinding;
    }
  }
}

const unused = async () => {
  throw new Error("These tests send no jobs.");
};

export type Collections = Readonly<Record<string, DataCollection>>;
type Answer = (handler: string, input: Json) => Promise<Json>;

/** Opens a release of a site with these collections, as its Site Worker and staff see it. */
export async function open(
  collections: Collections,
  {
    hides = false,
    answer,
    handlers = [],
  }: { hides?: boolean; answer?: Answer; handlers?: string[] } = {},
) {
  const release = await Effect.runPromise(
    openRelease({
      db: env.DB,
      queue: { send: unused, sendBatch: unused },
      files: env.FILES,
      limiter: { limit: unused },
      images: env.IMAGES,
      moduleSecret: "one long secret for each environment",
      secrets: {},
      environment: {
        id: "clinic",
        siteOrigin: "https://clinic.example",
        publicUrl: "https://staff.example/",
        mode: "simulated",
        preview: false,
        release: null,
      },
      site: { handlers, schedules: [] },
      modules: [{ module: data, options: { collections, published: [] } }],
    }),
  );
  /** Runs once this release is live, and again before the next one is prepared. */
  const settle = () => Effect.runPromise(release.settle());
  await Effect.runPromise(release.prepare({ hides }));
  await settle();
  const visit = { waitUntil: () => {}, callSite: answer ?? null };
  const invoke = async <Result>(operation: string, input: Json) => {
    const result = await Effect.runPromise(
      release.invoke({ module: "data", operation, input }, visit),
    );
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return result as Result;
  };
  /** Calls an operation of a page, such as `bookings.create`. */
  const staff = async <Result>(operation: string, input: Json) => {
    const found = release.findStaffOperation("/api/data/" + operation);
    if (!found?.run) throw new Error("Unknown staff operation.");
    const result = await Effect.runPromise(
      release.runStaff(found.run(input), {
        ...visit,
        staff: { id: "priya", email: "priya@clinic.example", owner: false, permissions: [] },
      }),
    );
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return result as Result;
  };
  /** The pages that Studio offers the owner. */
  const pages = async () => {
    const found = release.findStaffOperation("/api/studio/entries");
    if (!found?.run) throw new Error("Studio has no entries.");
    const owner = { id: "ada", email: null, owner: true, permissions: [] };
    const entries = await Effect.runPromise(
      release.runStaff(found.run(null), { ...visit, staff: owner }),
    );
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return (entries as readonly StudioEntry[]).flatMap((entry) =>
      entry.type === "group" ? entry.entries.filter((item) => item.type === "page") : [],
    );
  };
  const commit = (...operations: Operation[]) => invoke<CommitResult>("commit", operations);
  async function save(...operations: Operation[]) {
    const result = await commit(...operations);
    if (result.status !== "saved") throw new Error(JSON.stringify(result));
    return result.record;
  }
  return { invoke, staff, pages, commit, save, settle };
}
