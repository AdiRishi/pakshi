import type { Memberships } from "@pakshi/access-service";
import { giving, type People } from "@pakshi/customer-service";
import { action, fields, InvalidInput, page, personInStudio, type Database } from "@pakshi/runtime";
import { and, eq, gt, isNull, sql, type SQL } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { memberships } from "./membership.js";
import type { Plans, SavePeriod } from "./passes.js";
import { agreements, periods } from "./tables.js";

interface Row {
  readonly id: string;
  readonly customer: string;
  readonly since: number;
  readonly givenBy: string | null;
  readonly endedBy: string | null;
  readonly note: string | null;
  /** When the last period was over. A refund can come after its time had run out. */
  readonly over: number;
}

interface Options {
  readonly access: Memberships["Service"];
  readonly people: People;
  readonly plans: Plans["Service"];
  readonly record: SavePeriod;
}

const moment = (at: number) => new Date(at).toISOString();

/** Every pass, whoever paid for it. Staff give one, add time to it or end it. */
export function passPage(
  database: Database["Service"],
  { access, people, plans: { sold }, record }: Options,
) {
  const { db, run, batch } = database;
  const plan = (id: string) => sold.find((item) => item.plan === id);

  const find = (where: SQL, after: SQL, limit: number) =>
    run(
      db.all<Row>(sql`SELECT agreement_id AS id, customer_id AS customer,
          min(starts_at) AS since, max(given_by) AS givenBy, max(ended_by) AS endedBy,
          max(note) AS note, max(min(coalesce(ended_at, ends_at), ends_at)) AS over
        FROM ${agreements} JOIN ${periods} USING (agreement_id) WHERE ${where}
        GROUP BY agreement_id HAVING ${after}
        ORDER BY since DESC, id DESC LIMIT ${limit}`),
    );

  const end = Effect.fnUntraced(function* (agreementId: string) {
    const { email, id: member } = yield* personInStudio;
    const [pass] = yield* run(
      db.select().from(agreements).where(eq(agreements.agreementId, agreementId)),
    );
    if (!pass) return { status: "missing" } as const;
    const ended = { at: yield* Clock.currentTimeMillis, by: email ?? member };
    // After a lost reply no period is left, and this changes nothing.
    yield* batch([
      db
        .update(periods)
        .set({ endedAt: ended.at, endedBy: ended.by })
        .where(
          and(
            eq(periods.agreementId, agreementId),
            isNull(periods.endedAt),
            gt(periods.endsAt, ended.at),
          ),
        ),
      db
        .update(agreements)
        .set({ nonRenewingAt: sql`coalesce(non_renewing_at, ${ended.at})` })
        .where(eq(agreements.agreementId, agreementId)),
      access.end(pass, ended, sql`1`),
    ]);
    return { status: "done" } as const;
  });

  return page("passes", {
    label: { en: "Passes", fr: "Abonnements" },
    permission: ["read", "manage"],
    fields: {
      person: fields.text({ label: { en: "Person", fr: "Personne" } }),
      plan: fields.reference("plans", { label: { en: "Pass", fr: "Abonnement" } }),
      state: fields.select(["active", "scheduled", "expired", "ended"], {
        label: { en: "State", fr: "État" },
        optionLabels: {
          active: { en: "Active", fr: "Actif" },
          scheduled: { en: "Starts later", fr: "Commence plus tard" },
          expired: { en: "Expired", fr: "Expiré" },
          ended: { en: "Ended early", fr: "Terminé avant l'échéance" },
        },
      }),
      from: fields.datetime({ label: { en: "From", fr: "Depuis" } }),
      until: fields.datetime({ label: { en: "Until", fr: "Jusqu'au" } }),
      renews: fields.boolean({ label: { en: "Can be renewed", fr: "Renouvelable" } }),
      givenBy: fields.text({ label: { en: "Given by", fr: "Offert par" } }),
      endedBy: fields.text({ label: { en: "Ended by", fr: "Terminé par" } }),
      note: fields.text({ label: "Note", multiline: true }),
    },
    filters: ["person", "plan"],
    empty: { en: "Nobody has a pass yet", fr: "Personne n'a encore d'abonnement" },
    /** Newest first. The cursor holds what the last row is sorted by. */
    list: Effect.fnUntraced(function* ({ where = {}, cursor, limit }) {
      const conditions: SQL[] = [sql`1`];
      const { person, plan: wanted } = where;
      if (person !== undefined)
        conditions.push(sql`customer_id IN (${yield* people.matching(person)})`);
      if (Predicate.isString(wanted)) conditions.push(sql`plan = ${wanted}`);
      else if (wanted !== undefined) conditions.push(sql`0`);

      const [, since, id] = /^(\d+)\/(.+)$/u.exec(cursor ?? "") ?? [];
      if (cursor !== undefined && !id)
        return yield* new InvalidInput({ message: "This cursor belongs to another list." });
      const after = id ? sql`(since, id) < (${Number(since)}, ${id})` : sql`1`;
      const rows = yield* find(sql.join(conditions, sql` AND `), after, limit + 1);
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      const addresses = yield* people.addresses(items.map(({ customer }) => customer));
      const ids = JSON.stringify(items.map((item) => item.id));
      const passes = new Map(
        (yield* memberships(
          database,
          sql`agreement_id IN (SELECT value FROM json_each(${ids}))`,
        )).map((pass) => [pass.agreementId, pass]),
      );
      return {
        items: items.flatMap((item) => {
          const pass = passes.get(item.id);
          if (!pass) return [];
          return {
            id: item.id,
            person: addresses.get(item.customer) ?? null,
            plan: pass.plan,
            state: pass.status,
            from: moment(item.since),
            until: moment(pass.paidThrough ?? item.over),
            renews: pass.renews,
            givenBy: item.givenBy,
            endedBy: item.endedBy,
            note: item.note,
          };
        }),
        nextCursor: last && rows.length > limit ? `${last.since}/${last.id}` : null,
      };
    }),
    titles: Effect.fnUntraced(function* ({ collection, ids, search = "" }) {
      if (collection === "people") return yield* people.titles({ ...(ids && { ids }), search });
      if (ids) return ids.map((id) => ({ id, title: plan(id)?.title ?? id }));
      const text = search.trim().toLowerCase();
      const titles = new Map(sold.toReversed().map((item) => [item.plan, item.title]));
      return [...titles]
        .filter((words) => words.some((word) => word.toLowerCase().includes(text)))
        .map(([id, title]) => ({ id, title }))
        .slice(0, 50);
    }),
    actions: {
      give: action({
        label: { en: "Give a pass", fr: "Offrir un abonnement" },
        record: false,
        permission: "manage",
        input: {
          person: giving.person,
          plan: fields.reference("plans", {
            label: { en: "Pass", fr: "Abonnement" },
            required: true,
          }),
          until: fields.datetime({
            label: { en: "Until", fr: "Jusqu'au" },
            description: {
              en: "If they already have this pass, this adds the time from its end until then.",
              fr: "Si la personne a déjà cet abonnement, il est prolongé jusqu'à cette date.",
            },
            required: true,
          }),
          note: giving.note,
        },
        /** The key is the period's ID, so a repeat after a lost reply adds no second one. */
        run: Effect.fnUntraced(function* ({ key, input: { person, plan: wanted, until, note } }) {
          const { email, id: member } = yield* personInStudio;
          const [given] = yield* run(db.select().from(periods).where(eq(periods.checkoutId, key)));
          if (given) return { status: "done" } as const;
          const chosen = plan(wanted);
          if (!chosen) return { status: "invalid", errors: { plan: "reference" } } as const;
          const customerId = yield* people.customerOf(person);
          if (customerId === null)
            return { status: "invalid", errors: { person: "reference" } } as const;
          const held = (yield* memberships(
            database,
            sql`customer_id = ${customerId} AND plan = ${wanted}`,
          )).find(({ renews }) => renews);
          const now = yield* Clock.currentTimeMillis;
          const startsAt = held?.paidThrough ?? now;
          const endsAt = Date.parse(until);
          if (endsAt <= startsAt) return { status: "invalid", errors: { until: "min" } } as const;
          yield* record(
            {
              checkoutId: key,
              checkoutOpenedAt: now,
              customerId,
              plan: wanted,
              resources: chosen.resources,
              ...(held && { agreementId: held.agreementId }),
              startsAt,
              endsAt,
              givenBy: email ?? member,
              note: note?.trim() || undefined,
            },
            null,
          );
          return { status: "done" } as const;
        }),
      }),
      end: action({
        label: { en: "End pass", fr: "Mettre fin à l'abonnement" },
        permission: "manage",
        when: { state: { active: true, scheduled: true, expired: false, ended: false } },
        confirm: {
          en: "It ends now, with everything it opens. This refunds nothing.",
          fr: "Il prend fin maintenant, avec tous ses accès. Rien n'est remboursé.",
        },
        run: ({ id }) => end(id),
      }),
    },
  });
}
