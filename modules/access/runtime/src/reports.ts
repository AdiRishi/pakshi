import type { People, Customers } from "@pakshi/customer-service";
import type { Payments, Sale } from "@pakshi/payment-service";
import { fields, page, pageByOffset, type Database, type Json } from "@pakshi/runtime";
import { openGrants, type AccessProblem } from "@repo/access-contract";
import { count, desc, eq, lte, sql, type SQL } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Resources } from "./resources.js";
import { reports } from "./tables.js";

/** The same time that a failed job is kept, so staff have a month to look at either. */
const lifetime = 30 * 24 * 60 * 60 * 1000;

function stateOf(sale: Sale | undefined) {
  if (!sale) return "unpaid";
  return sale.balance.full ? "refunded" : sale.delivery;
}

const isPart = Schema.is(Schema.Struct({ contains: Schema.String }));

/** Every report has a reference, so a search for those without one finds nothing. */
const named = (condition: Json) =>
  isPart(condition)
    ? sql`instr(${reports.reference}, ${condition.contains.trim().toLowerCase()}) > 0`
    : sql`0`;

interface Options {
  readonly customers: Customers["Service"];
  readonly people: People;
  readonly library: (
    userId: string,
    requested: readonly string[],
  ) => Effect.Effect<ReadonlySet<string>, Error>;
  readonly resources: Resources;
  /** Null on a site that sells nothing through Payments. */
  readonly payments: Payments["Service"] | null;
}

export function openReports(
  { db, run }: Database["Service"],
  { customers, people, library, resources, payments }: Options,
) {
  /**
   * Saves what a visitor could open. A repeat about the same thing keeps its reference, and the
   * purchase that they named before. Null for something that nobody sells and nobody has, or one
   * visitor could fill the list with inventions.
   */
  const save = Effect.fnUntraced(function* (
    userId: string,
    { resource, checkoutId }: AccessProblem,
  ) {
    if ((yield* resources.unknown([resource])).length) return null;
    const now = yield* Clock.currentTimeMillis;
    const named = checkoutId?.toLowerCase();
    const seen = {
      granted: (yield* library(userId, [resource])).has(resource),
      reportedAt: now,
      expiresAt: now + lifetime,
    };
    const reference = "pk_" + crypto.getRandomValues(new Uint8Array(8)).toHex();
    const [saved] = yield* run(
      db
        .insert(reports)
        .values({ reference, userId, resource, checkoutId: named, ...seen })
        .onConflictDoUpdate({
          target: [reports.userId, reports.resource],
          set: { ...seen, ...(named !== undefined && { checkoutId: named }) },
        })
        .returning({ reference: reports.reference, expiresAt: reports.expiresAt }),
    );
    return saved ?? { reference, expiresAt: seen.expiresAt };
  });

  /** What each person can open now, as `customer resource`. */
  const openFor = Effect.fnUntraced(function* (customerIds: readonly string[]) {
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* run(
      db.all<{ customer: string; resource: string }>(sql`WITH input AS (SELECT ${now} AS now)
        SELECT DISTINCT customer_id AS customer, resource FROM (${sql.raw(openGrants)})
        WHERE customer_id IN (SELECT value FROM json_each(${JSON.stringify(customerIds)}))`),
    );
    return new Set(rows.map(({ customer, resource }) => `${customer} ${resource}`));
  });

  /** Whose account each of these checkouts opened something for. */
  const recipients = Effect.fnUntraced(function* (checkoutIds: readonly string[]) {
    const rows = yield* run(
      db.all<{ source: string; customer: string }>(sql`SELECT DISTINCT source,
          customer_id AS customer FROM access_grants
        WHERE kind IN ('purchase', 'pass') AND source IN (SELECT value FROM json_each(${JSON.stringify(checkoutIds)}))`),
    );
    return new Map(rows.map(({ source, customer }) => [source, customer]));
  });

  const list = Effect.fnUntraced(function* (
    range: { limit: number; offset: number },
    wanted: SQL | undefined,
  ) {
    const rows = yield* run(
      db
        .select()
        .from(reports)
        .where(wanted)
        .orderBy(desc(reports.reportedAt), reports.reference)
        .limit(range.limit)
        .offset(range.offset),
    );
    const checkoutIds = rows.flatMap(({ checkoutId }) => checkoutId ?? []);
    const known = yield* customers.find({ userIds: rows.map(({ userId }) => userId) });
    const customerOf = new Map(known.map(({ id, userId }) => [userId, id]));
    const owners = yield* recipients(checkoutIds);
    const open = yield* openFor(known.map(({ id }) => id));
    const emails = yield* people.accounts(rows.map(({ userId }) => userId));
    const addresses = yield* people.addresses([...owners.values()]);
    const sales = payments && (yield* payments.sales(checkoutIds));
    return rows.map(({ reference, userId, resource, checkoutId, granted, reportedAt }) => {
      const owner = checkoutId === null ? undefined : owners.get(checkoutId);
      const sale = checkoutId === null ? undefined : sales?.get(checkoutId);
      return {
        id: reference,
        reference,
        person: emails.get(userId) ?? null,
        what: resource,
        at: new Date(reportedAt).toISOString(),
        couldOpen: granted,
        canOpen: open.has(`${customerOf.get(userId)} ${resource}`),
        sale: sales && checkoutId !== null ? stateOf(sale) : null,
        recipient: owner === undefined ? null : (addresses.get(owner) ?? null),
        checkoutId,
      };
    });
  });

  const studio = page("reports", {
    label: { en: "Problem reports", fr: "Signalements" },
    permission: ["read", "manage"],
    badge: Effect.map(
      Effect.suspend(() => run(db.select({ count: count() }).from(reports))),
      ([row]) => row?.count ?? 0,
    ),
    fields: {
      person: fields.text({ label: { en: "Person", fr: "Personne" } }),
      /** What the visitor was told to send. */
      reference: fields.text({ label: { en: "Support reference", fr: "Référence" } }),
      what: fields.reference("resources", { label: { en: "What", fr: "Contenu" } }),
      at: fields.datetime({ label: { en: "Reported", fr: "Signalé" } }),
      couldOpen: fields.boolean({
        label: { en: "Could open it then", fr: "Accès au moment du signalement" },
      }),
      canOpen: fields.boolean({ label: { en: "Can open it now", fr: "Accès actuel" } }),
      sale: fields.select(["done", "pending", "failed", "refunded", "unpaid"], {
        label: { en: "The purchase they named", fr: "Achat indiqué" },
        optionLabels: {
          done: { en: "Paid and delivered", fr: "Payé et fourni" },
          pending: { en: "Paid, not delivered yet", fr: "Payé, pas encore fourni" },
          failed: { en: "Paid, could not be delivered", fr: "Payé, impossible à fournir" },
          refunded: { en: "Paid and refunded", fr: "Payé et remboursé" },
          unpaid: { en: "Not paid", fr: "Non payé" },
        },
      }),
      recipient: fields.text({ label: { en: "Bought for", fr: "Acheté pour" } }),
      checkoutId: fields.text({ label: { en: "Checkout ID", fr: "Identifiant d'achat" } }),
    },
    empty: { en: "Nobody has reported a problem", fr: "Aucun problème signalé" },
    filters: ["reference"],
    list: ({ where: { reference } = {}, ...query }) =>
      pageByOffset((range) => list(range, reference === undefined ? undefined : named(reference)))(
        query,
      ),
    titles: resources.titles,
    delete: {
      permission: "manage",
      run: Effect.fnUntraced(function* ({ id }) {
        const [gone] = yield* run(
          db
            .delete(reports)
            .where(eq(reports.reference, id))
            .returning({ reference: reports.reference }),
        );
        return { status: gone ? "deleted" : "missing" } as const;
      }),
    },
  });

  const cleanUp = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    yield* run(db.delete(reports).where(lte(reports.expiresAt, now)));
  });

  return { save, studio, cleanUp };
}
