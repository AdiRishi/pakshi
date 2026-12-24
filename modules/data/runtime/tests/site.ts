import media from "@pakshi/media-runtime";
import type { CommitResult, DataCollection, Operation } from "@repo/data-contract";
import type { MediaAsset, MediaStarted, MediaUploaded } from "@repo/media-contract";
import type { Json } from "@repo/protocol";
import { openRelease } from "@repo/runtime-context";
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
    library = false,
  }: { hides?: boolean; answer?: Answer; handlers?: string[]; library?: boolean } = {},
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
        release: null,
      },
      site: { handlers, schedules: [] },
      modules: [
        { module: data, options: { collections, published: [] } },
        ...(library ? [{ module: media, options: {} }] : []),
      ],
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
  /** Downloads the list of a collection, as a file that the browser saves. */
  const download = async (collection: string, query: Json) => {
    const found = release.findStaffOperation(`/api/data/${collection}.export`);
    if (!found?.raw) throw new Error("Unknown download.");
    const url = new URL("https://staff.example/");
    url.searchParams.set("query", JSON.stringify(query));
    return Effect.runPromise(
      release.runStaff(found.raw(new Request(url)), {
        ...visit,
        staff: { id: "priya", email: null, owner: false, permissions: [] },
      }),
    );
  };
  const curator = { ...visit, staff: { id: "priya", email: null, owner: true, permissions: [] } };
  /** Calls the library as the site's owner. */
  async function files<Result>(operation: string, input: Json) {
    const found = release.findStaffOperation("/api/media/" + operation);
    if (!found?.run) throw new Error("The site has no library.");
    const result = await Effect.runPromise(release.runStaff(found.run(input), curator));
    // SAFETY: The module encodes each result with the schema this contract type comes from.
    return result as Result;
  }
  async function upload(name: string, type: string, isPrivate: boolean): Promise<MediaAsset> {
    const details = { name, type, bytes: 4, folder: "", alt: "", private: isPrivate };
    const started = await files<MediaStarted>("start", details);
    const part = release.findStaffOperation("/api/media/part")?.raw;
    if (started.status === "refused" || !part) throw new Error("The upload was refused.");
    const { id } = started;
    const url = `https://staff.example/?id=${id}&part=1`;
    const request = part(new Request(url, { method: "PUT", body: "%PDF" }));
    const answer = await Effect.runPromise(release.runStaff(request, curator));
    const { tag } = await answer.json<{ tag: string }>();
    const saved = await files<MediaUploaded>("finish", { id, parts: [tag] });
    if (saved.status === "refused") throw new Error(saved.reason);
    return saved.file;
  }
  const commit = (...operations: Operation[]) => invoke<CommitResult>("commit", operations);
  async function save(...operations: Operation[]) {
    const result = await commit(...operations);
    if (result.status !== "saved") throw new Error(JSON.stringify(result));
    return result.record;
  }
  return { invoke, staff, download, commit, save, settle, files, upload };
}
