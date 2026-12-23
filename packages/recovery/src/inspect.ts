import type { ReleaseBuild } from "@repo/release-format";
import { z } from "zod";

import { databaseRequest, type DatabaseTarget } from "./cloudflare.ts";

interface Inspection extends DatabaseTarget {
  readonly build: ReleaseBuild;
  readonly reference?: string;
  readonly send?: typeof fetch;
}

const count = z.int().nonnegative().nullable();
const report = z.object({
  submissions: count,
  pendingEmails: count,
  failedEmails: count,
  dueSchedules: count,
  staleUploads: count,
  submission: z.enum(["accepted", "unknown"]),
  delivery: z.enum(["pending", "failed", "sent", "unknown"]),
});

export async function inspectDeployment(options: Inspection) {
  const { build, reference, send = fetch } = options;
  const { forms, content, media } = build.config;
  if (reference !== undefined && !z.uuidv4().safeParse(reference).success) {
    throw new Error("Provide a valid form receipt.");
  }
  const signal = AbortSignal.timeout(30_000);
  async function query<Row extends z.ZodType>(row: Row, sql: string, params: string[] = []) {
    const response = await databaseRequest(
      options,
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
  }

  // Email retains delivery history when a later release disables notifications.
  let email = Boolean(forms?.notify);
  if (forms && !email) {
    const history = await query(
      z.object({ available: z.union([z.literal(0), z.literal(1)]) }),
      "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='email_deliveries') AS available",
    );
    email = history.available === 1;
  }

  const now = Date.now();
  const staleBefore = now - 24 * 60 * 60 * 1000;
  const accepted = `CASE WHEN EXISTS(SELECT 1 FROM forms_submissions WHERE receipt=input.ref)
    THEN 'accepted' ELSE 'unknown' END`;
  const notification =
    "coalesce((SELECT status FROM email_deliveries WHERE receipt=input.ref), 'unknown')";
  const stale =
    "(SELECT count(*) FROM media_assets WHERE status<>'ready' AND created_at<=input.cutoff)";
  const { submission, delivery, ...counts } = await query(
    report,
    `
    SELECT
      ${forms ? "(SELECT count(*) FROM forms_submissions)" : "NULL"} AS submissions,
      ${email ? "(SELECT count(*) FROM email_deliveries WHERE status='pending')" : "NULL"} AS pendingEmails,
      ${email ? "(SELECT count(*) FROM email_deliveries WHERE status='failed')" : "NULL"} AS failedEmails,
      ${content ? "(SELECT count(*) FROM content_schedule WHERE due<=input.now)" : "NULL"} AS dueSchedules,
      ${media ? stale : "NULL"} AS staleUploads,
      ${forms && reference ? accepted : "'unknown'"} AS submission,
      ${email && reference ? notification : "'unknown'"} AS delivery
    FROM (SELECT ? AS ref, CAST(? AS INTEGER) AS now, CAST(? AS INTEGER) AS cutoff) AS input
  `,
    [reference ?? "", String(now), String(staleBefore)],
  );
  return { ...counts, receipt: reference === undefined ? null : { submission, delivery } };
}
