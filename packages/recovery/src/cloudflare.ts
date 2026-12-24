import { setTimeout as delay } from "node:timers/promises";

import { z } from "zod";

import type { BackupSource } from "./index.ts";
import { isBackupTable } from "./snapshot.ts";

export interface DatabaseTarget {
  readonly accountId: string;
  readonly token: string;
  readonly databaseId: string;
}

interface CloudflareTarget extends DatabaseTarget {
  readonly mediaBucketName?: string;
  readonly filesBucketName?: string;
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

const mediaKey = z.tuple([z.literal("media"), z.uuidv4(), z.enum(["original", "small", "large"])]);

const fileListing = z.object({
  success: z.literal(true),
  result: z.array(z.object({ key: z.string(), size: z.int().nonnegative() })),
  result_info: z
    .object({ is_truncated: z.boolean().optional(), cursor: z.string().optional() })
    .optional(),
});

function bucketUrl(accountId: string, name: string | undefined, contents: string) {
  if (!name || !/^[a-z0-9-]+$/u.test(name))
    throw new Error(`A backup of ${contents} requires a valid R2 bucket.`);
  return `${accountUrl(accountId)}/r2/buckets/${name}/objects`;
}

function failure(operation: string, signal: AbortSignal) {
  return new Error(signal.aborted ? `${operation} timed out.` : `${operation} failed.`);
}

function accountUrl(accountId: string) {
  if (!/^[\w-]+$/u.test(accountId)) throw new Error("Invalid Cloudflare account ID.");
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}`;
}

class RefusedRequest extends Error {
  readonly status: number;

  constructor(operation: string, status: number) {
    super(`${operation} returned HTTP ${status}.`);
    this.status = status;
  }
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
    throw new RefusedRequest(operation, response.status);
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
  { accountId, token, databaseId, mediaBucketName, filesBucketName }: CloudflareTarget,
  send: typeof fetch = fetch,
): Required<BackupSource> {
  const headers = { authorization: `Bearer ${token}` };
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
        "SELECT json_group_array(name) AS names FROM sqlite_schema WHERE type='table'",
      );
      try {
        return z.array(z.string()).parse(JSON.parse(names));
      } catch {
        throw new Error("D1 could not list application tables.");
      }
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
    async listFiles(prefix) {
      const operation = "R2 file listing";
      const url = new URL(bucketUrl(accountId, filesBucketName, "module files"));
      url.searchParams.set("prefix", prefix);
      url.searchParams.set("per_page", "1000");
      const files = [];
      for (;;) {
        const signal = AbortSignal.timeout(30_000);
        const response = await request(send, operation, url.href, signal, { headers });
        const page = fileListing.safeParse(await response.json().catch(() => null));
        if (!page.success || page.data.result.some(({ key }) => !key.startsWith(prefix)))
          throw failure(operation, signal);
        files.push(...page.data.result);
        const { is_truncated: more, cursor } = page.data.result_info ?? {};
        if (!more) return files;
        if (!cursor) throw failure(operation, signal);
        url.searchParams.set("cursor", cursor);
      }
    },
    async readFile(key) {
      // A module can use any key, so a slash or a dot must not become part of the address.
      const url = `${bucketUrl(accountId, filesBucketName, "module files")}/${encodeURIComponent(key)}`;
      try {
        return await download("R2 file download", url, { headers });
      } catch (error) {
        if (error instanceof RefusedRequest && error.status === 404) return null;
        throw error;
      }
    },
    async readObject(key) {
      if (!mediaKey.safeParse(key.split("/")).success) throw new Error("Invalid object key.");
      const url = `${bucketUrl(accountId, mediaBucketName, "media")}/${key}`;
      return download("R2 media download", url, { headers });
    },
  };
}
