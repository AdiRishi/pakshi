import { giving, type People } from "@pakshi/customer-service";
import { action, fields, InvalidInput, page, personInStudio, type Database } from "@pakshi/runtime";
import { and, eq, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type { Resources } from "./resources.js";
import { grants } from "./tables.js";

const kinds = { bought: "purchase", pass: "pass", given: "gift" } as const;
const reasons = { purchase: "bought", pass: "pass", gift: "given" } as const;
const isReason = (value: string): value is keyof typeof kinds => Object.hasOwn(kinds, value);

interface Row {
  readonly id: string;
  readonly kind: keyof typeof reasons;
  readonly customer: string;
  readonly resources: string;
  readonly since: number;
  /** When the last part is over, or was. Null if that is never. */
  readonly until: number | null;
  readonly state: "open" | "later" | "ended";
  readonly givenBy: string | null;
  readonly endedBy: string | null;
  readonly note: string | null;
  readonly source: string;
}

const moment = (at: number | null) => (at === null ? null : new Date(at).toISOString());

/** The list of who can open what and why. A pass is one row, however many periods it has. */
export function peoplePage({ db, run }: Database["Service"], people: People, resources: Resources) {
  const find = Effect.fnUntraced(function* (where: SQL, after: SQL, limit: number) {
    const now = yield* Clock.currentTimeMillis;
    // A refund can come after the time had run out, so whichever was first counts.
    const over = sql`min(coalesce(ended_at, ends_at), coalesce(ends_at, ended_at))`;
    return yield* run(
      db.all<Row>(sql`SELECT kind || ':' || coalesce(agreement_id, source) AS id, kind,
          customer_id AS customer, json_group_array(DISTINCT resource) AS resources,
          min(starts_at) AS since,
          CASE WHEN count(*) FILTER (WHERE ended_at IS NULL AND ends_at IS NULL) THEN NULL
            ELSE max(${over}) END AS until,
          CASE
            WHEN count(*) FILTER (WHERE ended_at IS NULL AND starts_at <= ${now}
              AND (ends_at IS NULL OR ends_at > ${now})) THEN 'open'
            WHEN count(*) FILTER (WHERE ended_at IS NULL AND starts_at > ${now}) THEN 'later'
            ELSE 'ended' END AS state,
          max(given_by) AS givenBy, max(ended_by) AS endedBy,
          max(note) AS note, min(source) AS source
        FROM ${grants} WHERE ${where}
        GROUP BY kind, coalesce(agreement_id, source)
        HAVING ${after} ORDER BY since DESC, id DESC LIMIT ${limit}`),
    );
  });

  const end = Effect.fnUntraced(function* (id: string) {
    const { email, id: member } = yield* personInStudio;
    const [kind = "", ...rest] = id.split(":");
    const row = and(eq(sql`${grants.kind}`, kind), eq(grants.source, rest.join(":")));
    const now = yield* Clock.currentTimeMillis;
    if (kind === "pass")
      return {
        status: "refused",
        message: "This belongs to a pass, which ends as a whole.",
      } as const;
    yield* run(
      db
        .update(grants)
        .set({ endedAt: now, endedBy: email ?? member })
        .where(and(row, isNull(grants.endedAt), or(isNull(grants.endsAt), gt(grants.endsAt, now)))),
    );
    // After a lost reply it has already ended.
    const [found] = yield* run(db.select({ source: grants.source }).from(grants).where(row));
    return { status: found ? "done" : "missing" } as const;
  });

  return page("people", {
    label: { en: "Who can open what", fr: "Qui a accès à quoi" },
    permission: ["read", "manage"],
    fields: {
      person: fields.text({ label: { en: "Person", fr: "Personne" } }),
      what: fields.reference("resources", {
        label: { en: "What", fr: "Contenu" },
        many: true,
      }),
      why: fields.select(["bought", "pass", "given"], {
        label: { en: "Why", fr: "Raison" },
        optionLabels: {
          bought: { en: "Bought", fr: "Acheté" },
          pass: { en: "Pass", fr: "Abonnement" },
          given: { en: "Given by staff", fr: "Offert par l'équipe" },
        },
      }),
      state: fields.select(["open", "later", "ended"], {
        label: { en: "Access", fr: "Accès" },
        optionLabels: {
          open: { en: "Open", fr: "Ouvert" },
          later: { en: "Starts later", fr: "Commence plus tard" },
          ended: { en: "Ended", fr: "Terminé" },
        },
      }),
      from: fields.datetime({ label: { en: "From", fr: "Depuis" } }),
      until: fields.datetime({ label: { en: "Until", fr: "Jusqu'au" } }),
      givenBy: fields.text({ label: { en: "Given by", fr: "Offert par" } }),
      endedBy: fields.text({ label: { en: "Ended by", fr: "Terminé par" } }),
      note: fields.text({ label: "Note", multiline: true }),
      checkoutId: fields.text({ label: { en: "Checkout ID", fr: "Identifiant d'achat" } }),
    },
    filters: ["person", "what", "why"],
    empty: { en: "Nobody has access to anything yet", fr: "Personne n'a encore d'accès" },
    /** Newest first. The cursor holds what the last row is sorted by. */
    list: Effect.fnUntraced(function* ({ where = {}, cursor, limit }) {
      const conditions: SQL[] = [sql`1`];
      const { person, what, why } = where;
      if (person !== undefined)
        conditions.push(sql`customer_id IN (${yield* people.matching(person)})`);
      if (Predicate.isString(what))
        // The other things that the same pass or purchase opens stay in the row.
        conditions.push(sql`(kind, coalesce(agreement_id, source)) IN (
          SELECT kind, coalesce(agreement_id, source) FROM ${grants} WHERE resource = ${what})`);
      else if (what !== undefined) conditions.push(sql`0`);
      if (Predicate.isString(why) && isReason(why)) conditions.push(sql`kind = ${kinds[why]}`);
      else if (why !== undefined) conditions.push(sql`0`);

      const [, since, id] = /^(\d+)\/(.+)$/u.exec(cursor ?? "") ?? [];
      if (cursor !== undefined && !id)
        return yield* new InvalidInput({ message: "This cursor belongs to another list." });
      const after = id ? sql`(since, id) < (${Number(since)}, ${id})` : sql`1`;
      const rows = yield* find(sql.join(conditions, sql` AND `), after, limit + 1);
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      const addresses = yield* people.addresses(items.map(({ customer }) => customer));
      return {
        items: items.map((row) => ({
          id: row.id,
          person: addresses.get(row.customer) ?? null,
          what: JSON.parse(row.resources),
          why: reasons[row.kind],
          state: row.state,
          from: moment(row.since),
          until: moment(row.until),
          givenBy: row.givenBy,
          endedBy: row.state === "ended" ? row.endedBy : null,
          note: row.note,
          checkoutId: row.kind === "purchase" ? row.source : null,
        })),
        nextCursor: last && rows.length > limit ? `${last.since}/${last.id}` : null,
      };
    }),
    titles: ({ collection, ...query }) =>
      collection === "people" ? people.titles(query) : resources.titles(query),
    actions: {
      give: action({
        label: { en: "Give access", fr: "Donner un accès" },
        record: false,
        permission: "manage",
        input: {
          person: giving.person,
          what: fields.reference("resources", {
            label: { en: "What", fr: "Contenu" },
            many: true,
            required: true,
          }),
          until: fields.datetime({
            label: { en: "Until", fr: "Jusqu'au" },
            description: { en: "Leave it empty for good.", fr: "Laissez vide pour toujours." },
          }),
          note: giving.note,
        },
        /** The key is the gift's ID, so a repeat after a lost reply gives nothing twice. */
        run: Effect.fnUntraced(function* ({ key, input: { person, what, until, note } }) {
          const { email, id: member } = yield* personInStudio;
          const now = yield* Clock.currentTimeMillis;
          const endsAt = until ? Date.parse(until) : null;
          if (endsAt !== null && endsAt <= now)
            return { status: "invalid", errors: { until: "min" } } as const;
          if ((yield* resources.unknown(what)).length)
            return { status: "invalid", errors: { what: "reference" } } as const;
          const customerId = yield* people.customerOf(person);
          if (customerId === null)
            return { status: "invalid", errors: { person: "reference" } } as const;
          // One statement can only hold 100 values, however many things staff choose.
          yield* run(
            db.run(sql`INSERT INTO ${grants}
              (kind, source, customer_id, starts_at, ends_at, given_by, note, resource)
              SELECT DISTINCT 'gift', ${key}, ${customerId}, ${now}, ${endsAt},
                ${email ?? member}, ${note?.trim() || null}, value
              FROM json_each(${JSON.stringify(what)}) WHERE true ON CONFLICT DO NOTHING`),
          );
          return { status: "done" } as const;
        }),
      }),
      end: action({
        label: { en: "End access", fr: "Mettre fin à l'accès" },
        permission: "manage",
        when: {
          why: { bought: true, given: true, pass: false },
          state: { open: true, later: true, ended: false },
        },
        confirm: {
          en: "It ends now. This refunds nothing.",
          fr: "L'accès prend fin maintenant. Rien n'est remboursé.",
        },
        run: ({ id }) => end(id),
      }),
    },
  });
}
