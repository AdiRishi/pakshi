import { isDay } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  checkLimit,
  Database,
  type Finds,
  readPage,
  type Site,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Kind } from "../contract/document.ts";
import { FiscalStatus, type invoices } from "../contract/index.ts";
import { readFormerIssuers, readIssuers } from "../issuers/rows.ts";
import { readySql } from "../keeping/keep.ts";
import { daysOfTaxYear } from "../rules/series.ts";
import { forStaff } from "../texts/staff/index.ts";
import { today, todayOf } from "../today.ts";
import { urlOf } from "./named.ts";

type Asked = InputOf<typeof invoices, "list">;
/** What somebody narrows the list by. */
export type Narrowed = Pick<Asked, "search" | "kind" | "issuer" | "isReady" | "days">;

const storedColumns = {
  id: Schema.String,
  kind: Kind,
  number: Schema.String,
  secret: Schema.String,
  issued_on: Schema.String,
  issuer_name: Schema.String,
  buyer_name: Schema.String,
  is_late: Schema.BooleanFromBit,
  currency: Schema.String,
  net: Schema.Int,
  gross: Schema.Int,
};
const Row = Schema.Struct({
  ...storedColumns,
  ready: Schema.BooleanFromBit,
  archived: Schema.BooleanFromBit,
  status: Schema.NullOr(FiscalStatus),
  corrects: Schema.fromJsonString(Schema.Array(Schema.Struct({ number: Schema.String }))),
});
const columns = `${Object.keys(storedColumns).join(", ")}, ${readySql} AS ready,
  copy_bytes IS NOT NULL AS archived, fiscal ->> 'status' AS status,
  content ->> '$.document.corrects' AS corrects`;
const readRow = Schema.decodeUnknownEffect(Row);

const daysOf = Effect.fnUntraced(function* (days: Narrowed["days"], id: string | null) {
  if (days !== "tax_year") return days ?? ([null, null] as const);
  const issuers = [...(yield* readIssuers), ...(yield* readFormerIssuers)];
  const issuer = issuers.find((one) => (id === null ? one.isMain : one.id === id));
  return daysOfTaxYear(yield* issuer ? todayOf(issuer) : today, issuer?.yearStarts ?? 1);
});

/** The question of the list, as SQL. */
export const matching = Effect.fnUntraced(function* ({
  search,
  kind,
  issuer,
  isReady,
  days,
}: Narrowed) {
  const [from, to] = yield* daysOf(days, issuer);
  if (![from, to].every((day) => day === null || isDay(day)))
    return yield* staffRefusal("invalid", forStaff.said("noDay"));
  const words = search?.trim() ?? "";
  const all: readonly (readonly [text: string, ...values: string[]])[] = [
    ...(words
      ? [
          [
            "(instr(lower(number), lower(?)) OR instr(lower(buyer_name), lower(?)))",
            words,
            words,
          ] as const,
        ]
      : []),
    ...(kind === null ? [] : [["kind = ?", kind] as const]),
    ...(issuer === null ? [] : [["issuer_id = ?", issuer] as const]),
    ...(isReady === undefined ? [] : [[isReady ? readySql : `NOT ${readySql}`] as const]),
    ...(from === null ? [] : [["issued_on >= ?", from] as const]),
    ...(to === null ? [] : [["issued_on <= ?", to] as const]),
  ];
  return {
    text: all.map(([text]) => text).join(" AND ") || "1",
    values: all.flatMap(([, ...values]) => values),
  };
});

const listed = Effect.fnUntraced(function* ({ secret, currency, ...one }: typeof Row.Type) {
  return {
    id: one.id,
    kind: one.kind,
    number: one.number,
    url: yield* urlOf(secret),
    issuedOn: one.issued_on,
    issuer: one.issuer_name,
    buyer: one.buyer_name,
    corrects: one.corrects.map(({ number }) => number),
    isLate: one.is_late,
    isReady: one.ready,
    isArchived: one.archived,
    fiscalStatus: one.status,
    net: wireMoney(one.net, currency),
    gross: wireMoney(one.gross, currency),
  };
});

/** Documents as the list has them, the oldest first. */
export const findListed = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Row,
    execute: () => sql`SELECT ${sql.literal(columns)} FROM invoices_documents
      WHERE ${where} ORDER BY issued_at, rowid`,
  });
  return yield* Effect.forEach(yield* read(), listed);
});

const Somebody = Schema.Struct({ id: Schema.String, name: Schema.String });

/** Also those that staff have removed since. Each has a few series, so this reads a few rows. */
const readWhoIssued = Effect.gen(function* () {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Somebody,
    execute: () => sql`SELECT issuer_id AS id, (SELECT issuer_name FROM invoices_documents d
        WHERE d.issuer_id = s.issuer_id ORDER BY kind DESC, prefix DESC, count DESC LIMIT 1) AS name
      FROM (SELECT DISTINCT issuer_id FROM invoices_series) s
      WHERE name IS NOT NULL ORDER BY name`,
  });
  return yield* read();
});

const readPageOf = Effect.fnUntraced(function* (asked: Omit<Asked, "limit"> & { limit: number }) {
  const { limit, cursor, total: counts, search, kind, issuer, isReady, days } = asked;
  const { rows, ...page } = yield* readPage({
    columns,
    from: "invoices_documents",
    where: yield* matching(asked),
    order: [
      { value: "issued_at", is: "number", direction: "desc" },
      { value: "id", is: "text", direction: "desc" },
    ],
    limit,
    cursor,
    total: counts,
    list: ["invoices.list", search, kind, issuer, isReady ?? null, days],
  });
  const items = yield* Effect.forEach(rows, (row) =>
    Effect.flatMap(Effect.orDie(readRow(row)), listed),
  );
  return { ...page, items };
});

export const listDocuments = Effect.fnUntraced(function* (asked: Asked) {
  const page = yield* readPageOf({ ...asked, limit: yield* checkLimit(asked.limit) });
  return { ...page, issuers: yield* readWhoIssued };
});

/** A document by a part of its number, or by its buyer. */
export const findDocuments: Finds<Database | Site> = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [any] = yield* sql`SELECT 1 FROM invoices_documents LIMIT 1`;
  if (!any) return [];
  return [
    {
      needs: "payments.read",
      label: forStaff.said("find"),
      find: Effect.fnUntraced(function* (search, limit) {
        const nothing = { kind: null, issuer: null, days: null, cursor: null };
        const { items } = yield* readPageOf({ ...nothing, search, limit });
        return items.map(({ id, number, buyer }) => ({
          title: number,
          hint: buyer,
          opens: { place: "invoice", id },
        }));
      }),
    },
  ];
});
