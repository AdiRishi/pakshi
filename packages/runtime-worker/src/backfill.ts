import {
  BackfillError,
  backfillReferences,
  type ReferenceBatch,
  type ReferenceLookup,
} from "@pakshi/content-runtime/backfill";
import type { ContentConfig } from "@repo/content-contract";
import { ReferenceTransform } from "@repo/migrations/backfills";
import type { WorkerEntrypoint } from "cloudflare:workers";
import * as Schema from "effect/Schema";

type Transform = WorkerEntrypoint & {
  transform(batch: ReferenceBatch): Promise<readonly ReferenceLookup[]>;
};

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(ReferenceTransform), {
  onExcessProperty: "error",
});

export async function handleBackfill(
  request: Request,
  db: D1Database,
  content: ContentConfig,
  loader: WorkerLoader,
) {
  const input = decode(await request.text());
  if (input._tag === "None") return new Response("Invalid reference backfill.", { status: 400 });
  const { script, ...fields } = input.value;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  const revision = new Uint8Array(hash).toHex();
  try {
    const progress = await backfillReferences(
      db,
      content,
      { ...fields, revision },
      (pinned, batch) => {
        if (pinned !== revision)
          throw new BackfillError(`Backfill ${fields.id} requires its original Worker revision.`);
        const worker = loader.load({
          compatibilityDate: "2026-12-01",
          mainModule: "transform.js",
          modules: { "transform.js": script },
          globalOutbound: null,
          limits: { cpuMs: 100, subRequests: 0 },
        });
        return worker.getEntrypoint<Transform>().transform(batch);
      },
    );
    return Response.json(progress);
  } catch (error) {
    if (error instanceof BackfillError) return new Response(error.message, { status: 400 });
    throw error;
  }
}
