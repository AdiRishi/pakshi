import { supportReference } from "@repo/diagnostics";
import type { ReleaseBuild } from "@repo/release-format";
import { z } from "zod";

import { databaseQuery, type DatabaseTarget } from "./cloudflare.ts";
import { inspectPurchase } from "./purchase.ts";

interface Inspection extends DatabaseTarget {
  readonly build: ReleaseBuild;
  readonly reference?: string;
  readonly send?: typeof fetch;
}

const present = z.literal([0, 1]);
const count = z.int().nonnegative().nullable();
const status = z.enum(["pending", "failed", "sent", "unknown"]);
const report = z.object({
  submissions: count,
  pendingEmails: count,
  failedEmails: count,
  pendingWebhooks: count,
  failedWebhooks: count,
  dueSchedules: count,
  staleUploads: count,
  submission: z.enum(["accepted", "erased", "unknown"]),
  delivery: status,
  webhook: status,
});

function deliveries(table: "email_deliveries" | "forms_webhook_deliveries" | null) {
  if (!table) return { pending: "NULL", failed: "NULL", status: "'unknown'" };
  return {
    pending: `(SELECT count(*) FROM ${table} WHERE status='pending')`,
    failed: `(SELECT count(*) FROM ${table} WHERE status='failed')`,
    status: `coalesce((SELECT status FROM ${table} WHERE receipt=input.ref), 'unknown')`,
  };
}

export async function inspectDeployment(options: Inspection) {
  const { build, reference, send = fetch } = options;
  const { content, media } = build.config;
  const reported = reference !== undefined && supportReference.test(reference);
  if (reference !== undefined && !reported && !z.uuidv4().safeParse(reference).success) {
    throw new Error("Provide a valid form receipt, checkout ID or support reference.");
  }
  const query = databaseQuery(options, send);

  // Older databases can lack tables, and delivery history can outlive its configuration.
  const tables = await query(
    z.object({
      submissions: present,
      tombstones: present,
      email: present,
      webhook: present,
      payments: present,
      access: present,
      reports: present,
      quotes: present,
    }),
    `SELECT
       count(*) FILTER (WHERE name='forms_submissions') AS submissions,
       count(*) FILTER (WHERE name='forms_tombstones') AS tombstones,
       count(*) FILTER (WHERE name='email_deliveries') AS email,
       count(*) FILTER (WHERE name='forms_webhook_deliveries') AS webhook,
       count(*) FILTER (WHERE name='payments_checkouts') AS payments,
       count(*) FILTER (WHERE name IN ('customers', 'access_purchases', 'access_memberships')) = 3 AS access,
       count(*) FILTER (WHERE name='access_reports') AS reports,
       count(*) FILTER (WHERE name='commerce_quotes') AS quotes
     FROM sqlite_schema WHERE type='table'`,
  );
  const email = deliveries(tables.email ? "email_deliveries" : null);
  const webhooks = deliveries(tables.webhook ? "forms_webhook_deliveries" : null);
  const accepted = tables.submissions
    ? "(SELECT 'accepted' FROM forms_submissions WHERE receipt=input.ref)"
    : "NULL";
  const erased = tables.tombstones
    ? "(SELECT 'erased' FROM forms_tombstones WHERE receipt=input.ref)"
    : "NULL";

  const now = Date.now();
  const staleBefore = now - 24 * 60 * 60 * 1000;
  const stale =
    "(SELECT count(*) FROM media_assets WHERE status<>'ready' AND created_at<=input.cutoff)";
  const { submission, delivery, webhook, ...counts } = await query(
    report,
    `
    SELECT
      ${tables.submissions ? "(SELECT count(*) FROM forms_submissions)" : "NULL"} AS submissions,
      ${email.pending} AS pendingEmails,
      ${email.failed} AS failedEmails,
      ${webhooks.pending} AS pendingWebhooks,
      ${webhooks.failed} AS failedWebhooks,
      ${content ? "(SELECT count(*) FROM content_schedule WHERE due<=input.now)" : "NULL"} AS dueSchedules,
      ${media ? stale : "NULL"} AS staleUploads,
      coalesce(${accepted}, ${erased}, 'unknown') AS submission,
      ${email.status} AS delivery,
      ${webhooks.status} AS webhook
    FROM (SELECT ? AS ref, CAST(? AS INTEGER) AS now, CAST(? AS INTEGER) AS cutoff) AS input
  `,
    [reference ?? "", String(now), String(staleBefore)],
  );
  const receipt = reference === undefined ? null : { submission, delivery, webhook };
  if (reference && submission === "unknown" && delivery === "unknown" && webhook === "unknown") {
    const purchase = await inspectPurchase(query, { reference, reported, now, tables });
    if (reported || purchase.payment !== "unknown") return { ...counts, receipt: null, purchase };
  }
  return { ...counts, receipt };
}
