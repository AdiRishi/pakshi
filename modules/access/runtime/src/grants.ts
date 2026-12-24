import {
  Memberships,
  type Purchase,
  type Purchases,
  type NamedResource,
} from "@pakshi/access-service";
import type { Database } from "@pakshi/runtime";
import { openGrants } from "@repo/access-contract";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { grants } from "./tables.js";

type Goods = Effect.Effect<readonly NamedResource[], Error>;

/** What the modules of this release name, which Access reads when staff choose. */
export class Shelf extends Context.Service<Shelf, { readonly goods: Goods[] }>()("access/Shelf") {}

export function openPurchases(
  { db, run }: Database["Service"],
  { goods }: Shelf["Service"],
): Purchases["Service"] {
  /** Accepts a checkout again only with the same customer and the same resources. */
  const record = Effect.fnUntraced(function* (
    { checkoutId, customerId, resources }: Purchase,
    refunded: boolean,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const [saved] = yield* run(
      db.all(sql`WITH incoming AS (
          SELECT DISTINCT ${customerId} AS customer_id, value AS resource
          FROM json_each(${JSON.stringify(resources)})
        ), previous AS MATERIALIZED (
          SELECT customer_id, resource FROM ${grants}
          WHERE kind = 'purchase' AND source = ${checkoutId}
        )
        INSERT INTO ${grants} (kind, source, customer_id, resource, starts_at, ended_at)
        SELECT 'purchase', ${checkoutId}, customer_id, resource, ${now}, ${refunded ? now : null}
        FROM incoming
        WHERE NOT EXISTS (SELECT 1 FROM previous) OR (
          NOT EXISTS (SELECT * FROM previous EXCEPT SELECT * FROM incoming) AND
          NOT EXISTS (SELECT * FROM incoming EXCEPT SELECT * FROM previous)
        )
        -- Once it has ended, a payment that is reported again does not open it.
        ON CONFLICT (kind, source, resource) DO UPDATE
        SET ended_at = coalesce(access_grants.ended_at, excluded.ended_at)
        RETURNING source`),
    );
    if (!saved) return yield* Effect.fail(new Error("The purchase does not match this checkout."));
  });
  return {
    fulfil: (purchase) => record(purchase, false),
    refund: (purchase) => record(purchase, true),
    names: (resources) => void goods.push(resources),
  };
}

export function openMemberships({ db }: Database["Service"]): Memberships["Service"] {
  return {
    grant: (period, resources, saved) => {
      const { checkoutId, agreementId, customerId, startsAt, endsAt } = period;
      return db.run(sql`INSERT INTO ${grants}
        (kind, source, agreement_id, customer_id, starts_at, ends_at, given_by, note, resource)
        SELECT DISTINCT 'pass', ${checkoutId}, ${agreementId}, ${customerId}, ${startsAt},
          ${endsAt}, ${period.givenBy ?? null}, ${period.note ?? null}, value
        FROM json_each(${JSON.stringify(resources)})
        -- A plan can change before the payment is confirmed again. The first grant stands.
        WHERE (${saved}) AND NOT EXISTS (
          SELECT 1 FROM ${grants} WHERE kind = 'pass' AND source = ${checkoutId})`);
    },
    end: ({ checkoutId, agreementId, customerId }, { at, by }, changed) =>
      db
        .update(grants)
        .set({ endedAt: at, endedBy: by ?? null })
        .where(
          and(
            eq(grants.agreementId, agreementId),
            eq(grants.customerId, customerId),
            checkoutId === undefined ? gt(grants.endsAt, at) : eq(grants.source, checkoutId),
            isNull(grants.endedAt),
            sql`(${changed})`,
          ),
        ),
  };
}

/** Everything that a customer can open now, or whichever of the named resources they can. */
export const openNow = ({ db, run }: Database["Service"]) =>
  Effect.fnUntraced(function* (customerId: string, requested: readonly string[] | null) {
    if (requested?.length === 0) return new Set<string>();
    const now = yield* Clock.currentTimeMillis;
    const wanted = requested
      ? sql`AND resource IN (SELECT value FROM json_each(${JSON.stringify(requested)}))`
      : sql.empty();
    const rows = yield* run(
      db.all<{ resource: string }>(sql`WITH input AS (SELECT ${now} AS now)
        SELECT DISTINCT resource FROM (${sql.raw(openGrants)})
        WHERE customer_id = ${customerId} ${wanted}`),
    );
    return new Set(rows.map(({ resource }) => resource));
  });
