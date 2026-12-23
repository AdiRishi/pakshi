import { setTimeout as delay } from "node:timers/promises";

import { schemaTable } from "@repo/schema-plan";
import { z } from "zod";

import type { BackupSource } from "./index.ts";
import { formTables, isBackupTable, retentionTables } from "./snapshot.ts";

export interface DatabaseTarget {
  readonly accountId: string;
  readonly token: string;
  readonly databaseId: string;
}

interface CloudflareTarget extends DatabaseTarget {
  readonly mediaBucketName?: string;
  readonly formFilesBucketName?: string;
}

const snapshot = z.object({
  at_bookmark: z.string().min(1),
  success: z.literal(true).optional(),
});

const progress = z.object({
  success: z.literal(true),
  result: z.discriminatedUnion("status", [
    snapshot.extend({ status: z.literal("active") }),
    snapshot.extend({
      status: z.literal("complete"),
      result: z.object({ signed_url: z.url({ protocol: /^https$/ }) }),
    }),
  ]),
});

const objectKey = z.union([
  z.tuple([z.literal("media"), z.uuidv4(), z.enum(["original", "small", "large"])]),
  z.tuple([z.literal("forms"), z.uuidv4()]),
]);

function failure(operation: string, signal: AbortSignal) {
  return new Error(signal.aborted ? `${operation} timed out.` : `${operation} failed.`);
}

function accountUrl(accountId: string) {
  if (!/^[\w-]+$/u.test(accountId)) throw new Error("Invalid Cloudflare account ID.");
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}`;
}

async function request(
  send: typeof fetch,
  operation: string,
  url: string,
  signal: AbortSignal,
  init: RequestInit,
) {
  let response: Response;
  try {
    response = await send(url, { ...init, signal, redirect: "error" });
  } catch {
    throw failure(operation, signal);
  }
  if (response.status !== 200 && !(operation === "D1 export" && response.status === 202)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`${operation} returned HTTP ${response.status}.`);
  }
  return response;
}

function databaseRequest(
  target: DatabaseTarget,
  action: "query" | "export",
  body: string,
  signal: AbortSignal,
  send: typeof fetch,
) {
  if (!/^[\w-]+$/u.test(target.databaseId)) throw new Error("Invalid D1 database ID.");
  const url = `${accountUrl(target.accountId)}/d1/database/${target.databaseId}/${action}`;
  return request(send, `D1 ${action}`, url, signal, {
    method: "POST",
    headers: { authorization: `Bearer ${target.token}`, "content-type": "application/json" },
    body,
  });
}

export function databaseQuery(target: DatabaseTarget, send: typeof fetch) {
  const signal = AbortSignal.timeout(30_000);
  return async function query<Row extends z.ZodType>(row: Row, sql: string, params: string[] = []) {
    const response = await databaseRequest(
      target,
      "query",
      JSON.stringify({ sql, params }),
      signal,
      send,
    );
    const result = z
      .object({
        success: z.literal(true),
        result: z.tuple([z.object({ success: z.literal(true), results: z.tuple([row]) })]),
      })
      .safeParse(await response.json().catch(() => null));
    if (!result.success) throw new Error("D1 could not provide deployment diagnostics.");
    return result.data.result[0].results[0];
  };
}

export function cloudflareSource(
  { accountId, token, databaseId, mediaBucketName, formFilesBucketName }: CloudflareTarget,
  send: typeof fetch = fetch,
): BackupSource {
  async function download(operation: string, url: string, init: RequestInit) {
    const signal = AbortSignal.timeout(15 * 60_000);
    const response = await request(send, operation, url, signal, init);
    if (!response.body) throw failure(operation, signal);
    const reader = response.body.getReader();
    // Network errors can include the signed URL even after the headers arrive.
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) controller.close();
          else controller.enqueue(chunk.value);
        } catch {
          controller.error(failure(operation, signal));
        }
      },
      cancel: () => reader.cancel().catch(() => undefined),
    });
  }

  return {
    databaseId,
    async moduleTables() {
      const query = databaseQuery({ accountId, token, databaseId }, send);
      const { names } = await query(
        z.object({ names: z.string() }),
        "SELECT json_group_array(name) AS names FROM sqlite_schema WHERE type='table' AND name GLOB 'ext_*'",
      );
      return z.array(z.string()).parse(JSON.parse(names));
    },
    async hasCollectionFields() {
      const query = databaseQuery({ accountId, token, databaseId }, send);
      const { available } = await query(
        z.object({ available: z.literal([0, 1]) }),
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?) AS available",
        [schemaTable],
      );
      return available === 1;
    },
    async hasFormRetention() {
      const query = databaseQuery({ accountId, token, databaseId }, send);
      const { forms, retention } = await query(
        z.object({ forms: z.int(), retention: z.int() }),
        `SELECT
           count(*) FILTER (WHERE name IN (${formTables.map(() => "?").join(",")})) AS forms,
           count(*) FILTER (WHERE name IN (${retentionTables.map(() => "?").join(",")})) AS retention
         FROM sqlite_schema WHERE type='table'`,
        [...formTables, ...retentionTables],
      );
      if (forms !== formTables.length || (retention !== 0 && retention !== retentionTables.length))
        throw new Error("Cannot back up an incomplete Forms schema.");
      return retention > 0;
    },
    async exportDatabase(tables) {
      // D1 interprets an empty filter as an export of the entire database.
      const selected = [...tables];
      if (!selected.length || !selected.every(isBackupTable)) {
        throw new Error("Select only application tables for a D1 backup.");
      }
      const signal = AbortSignal.timeout(5 * 60_000);
      let bookmark: string | undefined;
      while (!signal.aborted) {
        const response = await databaseRequest(
          { accountId, token, databaseId },
          "export",
          JSON.stringify({
            output_format: "polling",
            dump_options: { tables: selected },
            current_bookmark: bookmark,
          }),
          signal,
          send,
        );
        const parsed = progress.safeParse(await response.json().catch(() => null));
        if (!parsed.success) throw failure("D1 export", signal);
        const result = parsed.data.result;
        if (bookmark && bookmark !== result.at_bookmark) {
          throw new Error("D1 changed the backup bookmark during export.");
        }
        bookmark = result.at_bookmark;
        if (result.status === "complete") {
          const sql = await download("D1 download", result.result.signed_url, {});
          return { bookmark, sql };
        }
        await delay(500);
      }
      throw failure("D1 export", signal);
    },
    async readObject(key) {
      const parsed = objectKey.safeParse(key.split("/"));
      if (!parsed.success) throw new Error("Invalid object key.");
      const [module] = parsed.data;
      const bucketName = module === "forms" ? formFilesBucketName : mediaBucketName;
      if (!bucketName || !/^[a-z0-9-]+$/u.test(bucketName))
        throw new Error(`A ${module} backup requires a valid R2 bucket.`);
      const url = `${accountUrl(accountId)}/r2/buckets/${bucketName}/objects/${key}`;
      return download(`R2 ${module} download`, url, {
        headers: { authorization: `Bearer ${token}` },
      });
    },
  };
}
