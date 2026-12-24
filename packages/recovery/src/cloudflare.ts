import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

import { z } from "zod";

import type { BackupSource } from "./index.ts";
import type { LiveStore } from "./live.ts";
import { isBackupTable } from "./snapshot.ts";

export interface DatabaseTarget {
  readonly accountId: string;
  readonly token: string;
  readonly databaseId: string;
}

interface CloudflareTarget extends DatabaseTarget {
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

const fileListing = z.object({
  success: z.literal(true),
  result: z.array(z.object({ key: z.string(), size: z.int().nonnegative() })),
  result_info: z
    .object({ is_truncated: z.boolean().optional(), cursor: z.string().optional() })
    .optional(),
});

function bucketUrl(accountId: string, name: string | undefined) {
  if (!name || !/^[a-z0-9-]+$/u.test(name))
    throw new Error("A backup of module files requires a valid R2 bucket.");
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
  /** In seconds. */
  readonly retryAfter: number | undefined;

  constructor(operation: string, { status, headers }: Response) {
    super(`${operation} returned HTTP ${status}.`);
    this.status = status;
    this.retryAfter = Number(headers.get("Retry-After")) || undefined;
  }
}

/**
 * Cloudflare allows 1,200 requests in five minutes, and then refuses everything for as long. This
 * leaves some of them to the deployment around a restore.
 */
export const requestLimit = { requests: 900, minutes: 5 };
/** Cloudflare's API takes no larger file, in bytes. */
export const largestFile = 300_000_000;
const sent: number[] = [];

/** Sends a request that is safe to repeat. It stays below the limit and gets past a passing failure. */
async function patiently<A>(send: () => Promise<A>) {
  for (let tries = 1; ; tries++) {
    const first = sent.length < requestLimit.requests ? undefined : sent.shift();
    const now = Date.now();
    const at = Math.max(now, (first ?? 0) + requestLimit.minutes * 60_000);
    sent.push(at);
    if (at > now) await delay(at - now);
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof RefusedRequest) || tries === 6) throw error;
      if (error.status !== 429 && error.status < 500) throw error;
      const usual = error.status === 429 ? 60 : 2 ** (tries - 1);
      await delay((error.retryAfter ?? usual) * 1000);
    }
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
  if (
    response.status !== 200 &&
    !(/^D1 (?:export|import)$/u.test(operation) && response.status === 202)
  ) {
    await response.body?.cancel().catch(() => undefined);
    throw new RefusedRequest(operation, response);
  }
  return response;
}

function databaseRequest(
  target: DatabaseTarget,
  action: "query" | "export" | "import",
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

const longestSilence = 60_000;

/** Everybody on the staff of a standalone site as one JSON value, without passwords and sessions. */
export const staffQuery = `SELECT json_group_array(json_object('name', u.name, 'email', u.email,
    'owner', json(iif(m.owner, 'true', 'false')), 'permissions', json(m.permissions))) AS staff
  FROM staff_member m JOIN staff_user u ON u.id = m.user_id`;

export function cloudflareSource(
  { accountId, token, databaseId, filesBucketName }: CloudflareTarget,
  send: typeof fetch = fetch,
): Required<BackupSource> {
  const headers = { authorization: `Bearer ${token}` };
  async function download(operation: string, url: string, init: RequestInit) {
    const controller = new AbortController();
    const { signal } = controller;
    /** A large file can take hours, so only a silence ends the download. */
    async function whileReceiving<A>(answer: Promise<A>) {
      const silence = setTimeout(() => controller.abort(), longestSilence);
      return answer.finally(() => clearTimeout(silence));
    }
    const response = await whileReceiving(request(send, operation, url, signal, init));
    if (!response.body) throw failure(operation, signal);
    const reader = response.body.getReader();
    // Network errors can include the signed URL even after the headers arrive.
    return new ReadableStream<Uint8Array>({
      async pull(output) {
        try {
          const chunk = await whileReceiving(reader.read());
          if (chunk.done) output.close();
          else output.enqueue(chunk.value);
        } catch {
          output.error(failure(operation, signal));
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
    async staff() {
      const query = databaseQuery({ accountId, token, databaseId }, send);
      const { staff } = await query(z.object({ staff: z.string() }), staffQuery);
      return JSON.parse(staff);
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
        const body = JSON.stringify({
          output_format: "polling",
          dump_options: { tables: selected },
          current_bookmark: bookmark,
        });
        const response = await patiently(() =>
          databaseRequest({ accountId, token, databaseId }, "export", body, signal, send),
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
    async listFiles(prefix = "") {
      const operation = "R2 file listing";
      const url = new URL(bucketUrl(accountId, filesBucketName));
      url.searchParams.set("prefix", prefix);
      url.searchParams.set("per_page", "1000");
      const files = [];
      for (;;) {
        const signal = AbortSignal.timeout(10 * 60_000);
        const response = await patiently(() =>
          request(send, operation, url.href, signal, { headers }),
        );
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
      const url = `${bucketUrl(accountId, filesBucketName)}/${encodeURIComponent(key)}`;
      try {
        return await patiently(() => download("R2 file download", url, { headers }));
      } catch (error) {
        if (error instanceof RefusedRequest && error.status === 404) return null;
        throw error;
      }
    },
  };
}

const importing = z.object({
  success: z.literal(true),
  result: z.object({
    success: z.boolean().optional(),
    status: z.enum(["active", "complete", "error"]).nullish(),
    at_bookmark: z.string().nullish(),
    filename: z.string().nullish(),
    upload_url: z.url({ protocol: /^https$/u }).nullish(),
    error: z.string().nullish(),
  }),
});
const answers = z.object({
  success: z.literal(true),
  result: z.tuple([z.object({ results: z.array(z.unknown()) })]),
});

/** Writes a backup into a site's database and private bucket. */
export function cloudflareStore(
  target: Required<CloudflareTarget>,
  send: typeof fetch = fetch,
): LiveStore {
  const { accountId, token, filesBucketName } = target;
  return {
    listFiles: () => cloudflareSource(target, send).listFiles(),
    async query(sql) {
      const response = await patiently(() =>
        databaseRequest(
          target,
          "query",
          JSON.stringify({ sql }),
          AbortSignal.timeout(30_000),
          send,
        ),
      );
      return answers.parse(await response.json()).result[0].results;
    },
    async importSql(file) {
      const signal = AbortSignal.timeout(60 * 60_000);
      const sql = await openAsBlob(file);
      const hash = createHash("md5");
      for await (const chunk of sql.stream()) hash.update(chunk);
      const etag = hash.digest("hex");
      const ask = async (body: Record<string, string>) => {
        const text = JSON.stringify(body);
        const response = await patiently(() =>
          databaseRequest(target, "import", text, signal, send),
        );
        return importing.parse(await response.json()).result;
      };
      let state = await ask({ action: "init", etag });
      // Cloudflare already has the file if an earlier try uploaded it, and starts at once.
      if (state.upload_url) {
        await request(send, "D1 upload", state.upload_url, signal, { method: "PUT", body: sql });
        state = await ask({ action: "ingest", etag, filename: state.filename ?? "" });
      }
      while (state.status !== "complete") {
        // Cloudflare's own message can quote a customer's row.
        if (state.status === "error" || !state.at_bookmark)
          throw new Error("Cloudflare could not load the records. Run the command again.");
        await delay(1000);
        state = await ask({ action: "poll", current_bookmark: state.at_bookmark });
      }
    },
    async writeFile(key, path) {
      const url = `${bucketUrl(accountId, filesBucketName)}/${encodeURIComponent(key)}`;
      const body = await openAsBlob(path);
      await patiently(() =>
        request(send, "R2 file upload", url, AbortSignal.timeout(15 * 60_000), {
          method: "PUT",
          headers: { authorization: `Bearer ${token}` },
          body,
        }),
      );
    },
  };
}
