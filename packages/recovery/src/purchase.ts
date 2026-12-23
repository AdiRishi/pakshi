import { activeGrants } from "@repo/access-contract";
import { z } from "zod";

import type { databaseQuery } from "./cloudflare.ts";

const decision = z.enum(["granted", "denied", "unknown"]);
const purchase = z.object({
  payment: z.enum(["verified", "pending", "expired", "covered", "unknown"]),
  grant: z.enum(["granted", "inactive", "missing", "unknown"]),
  recipientAccess: decision,
  listenerAccess: decision,
  reportedVisit: decision,
  accountAtReport: z.enum(["recipient", "different", "unknown"]),
});

const unknownPurchase = {
  payment: "unknown",
  grant: "unknown",
  recipientAccess: "unknown",
  listenerAccess: "unknown",
  reportedVisit: "unknown",
  accountAtReport: "unknown",
} satisfies z.infer<typeof purchase>;

const visit = `SELECT checkout_id, user_id, resource AS requested, granted
  FROM input LEFT JOIN access_reports ON reference = ref AND expires_at > input.now`;
const checkout = `SELECT ref AS checkout_id, NULL AS user_id, NULL AS requested, NULL AS granted FROM input`;

const cart = `SELECT json_group_array(json_extract(line.value, '$.fulfilment.resource'))
  FROM commerce_quotes q, json_each(q.terms, '$.lines') line
  WHERE q.id = json_extract(item, '$.reference') AND q.buyer = buyer_id
    AND json_extract(q.terms, '$.recipientId') = json_extract(item, '$.recipientId')
    AND json_extract(line.value, '$.fulfilment.kind') = 'access'`;

interface Lookup {
  readonly reference: string;
  readonly now: number;
  readonly reported: boolean;
  readonly tables: { payments: number; access: number; reports: number; quotes: number };
}

export async function inspectPurchase(
  query: ReturnType<typeof databaseQuery>,
  { reference, now, reported, tables }: Lookup,
) {
  if (!(reported ? tables.reports : tables.payments)) return unknownPurchase;
  // Keep the comparison inside D1. Neither account ID leaves the environment.
  return query(
    purchase,
    `WITH input AS (SELECT ?1 AS ref, CAST(?2 AS INTEGER) AS now),
    visit AS (${reported ? visit : checkout}),
    attempt AS (
      SELECT v.*, c.status, c.buyer AS buyer_id, json_extract(c.terms, '$.amount') AS amount,
        json_extract(c.terms, '$.fulfilment') AS item
      FROM visit v LEFT JOIN ${tables.payments ? "payments_checkouts" : emptyPayments} c USING (checkout_id)
    ), terms AS (
      SELECT *, CASE json_extract(item, '$.kind')
        WHEN 'order' THEN json_extract(item, '$.recipientId')
        ELSE json_extract(item, '$.customerId') END AS recipient,
        CASE json_extract(item, '$.kind')
          WHEN 'access' THEN json_array(json_extract(item, '$.resource'))
          WHEN 'pass' THEN json_extract(item, '$.resources')
          ${tables.quotes ? `WHEN 'order' THEN (${cart})` : ""}
        END AS resources
      FROM attempt
    ), target AS (
      SELECT *, CASE
          WHEN requested IS NULL AND json_array_length(resources) = 1
            THEN json_extract(resources, '$[0]')
          WHEN requested IN (SELECT value FROM json_each(resources)) THEN requested
        END AS resource,
        ${tables.access ? "(SELECT id FROM customers WHERE user_id = terms.user_id)" : "NULL"} AS listener
      FROM terms
    )${tables.access ? `, active AS NOT MATERIALIZED (${activeGrants})` : ""}
    SELECT
      CASE WHEN requested IS NOT NULL AND resource IS NULL THEN 'unknown'
        WHEN status = 'paid' AND amount = 0 THEN 'covered'
        WHEN status = 'paid' THEN 'verified'
        WHEN status IN ('pending', 'creating') THEN 'pending'
        WHEN status = 'expired' THEN 'expired'
        ELSE 'unknown' END AS payment,
      CASE granted WHEN 1 THEN 'granted' WHEN 0 THEN 'denied' ELSE 'unknown' END AS reportedVisit,
      ${tables.access ? accessFacts : noAccessFacts}
    FROM target`,
    [reference.toLowerCase(), String(now)],
  );
}

const emptyPayments = "(SELECT NULL AS checkout_id, NULL AS status, NULL AS buyer, NULL AS terms)";
const noAccessFacts = `'unknown' AS grant, 'unknown' AS recipientAccess,
  'unknown' AS listenerAccess, 'unknown' AS accountAtReport`;
const accessFacts = `CASE WHEN resource IS NULL OR recipient IS NULL THEN 'unknown'
        WHEN EXISTS (SELECT 1 FROM active a WHERE a.customer_id = recipient
          AND a.resource = target.resource AND a.checkout_id = target.checkout_id) THEN 'granted'
        WHEN EXISTS (SELECT 1 FROM access_purchases p WHERE p.checkout_id = target.checkout_id
          AND p.resource = target.resource AND p.customer_id = recipient)
          OR EXISTS (SELECT 1 FROM access_memberships m WHERE m.checkout_id = target.checkout_id
          AND m.resource = target.resource AND m.customer_id = recipient) THEN 'inactive'
        ELSE 'missing' END AS grant,
      CASE WHEN resource IS NULL OR recipient IS NULL THEN 'unknown'
        WHEN EXISTS (SELECT 1 FROM active a WHERE a.customer_id = recipient
          AND a.resource = target.resource) THEN 'granted'
        ELSE 'denied' END AS recipientAccess,
      CASE WHEN user_id IS NULL THEN 'unknown'
        WHEN EXISTS (SELECT 1 FROM active a WHERE a.customer_id = listener
          AND a.resource = requested) THEN 'granted'
        ELSE 'denied' END AS listenerAccess,
      CASE WHEN user_id IS NULL OR resource IS NULL OR recipient IS NULL THEN 'unknown'
        WHEN listener = recipient THEN 'recipient'
        WHEN EXISTS (SELECT 1 FROM customers WHERE id = recipient AND user_id IS NOT NULL)
          THEN 'different'
        ELSE 'unknown' END AS accountAtReport`;
