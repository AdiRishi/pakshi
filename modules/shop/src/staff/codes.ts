import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  afterPosition,
  Database,
  pageSize,
  Refusal,
  type ReadThing,
  staffRefusal,
  takePage,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { findCodes } from "../cart/code.ts";
import type { pricing } from "../contract/pricing.ts";
import type { StaffInput, StaffOutput } from "../contract/staff.ts";
import { marketById } from "../prices/markets.ts";
import { nameOfCode, whyNotNow } from "../rules/codes.ts";
import { shopOfSite } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { maybeMinor, minorOf } from "./amounts.ts";
import { timeOf } from "./thing.ts";

export const listCodes = Effect.fnUntraced(function* ({
  search,
  cursor,
  market = "default",
}: StaffInput<"shop.codes"> & { readonly market?: string }) {
  const { sql } = yield* Database;
  const { currency } = yield* marketById(market);
  const start = nameOfCode(search);
  const rows = yield* findCodes(sql`market = ${market} AND currency = ${currency}
      AND ${start ? sql`code >= ${start} AND code <= ${`${start}\u{10FFFF}`}` : sql`1`}
      AND ${afterPosition(sql, cursor, sql`(created_at, code)`, "desc")}
    ORDER BY created_at DESC, code DESC LIMIT ${pageSize + 1}`);
  const { items, nextCursor } = takePage(rows, ({ createdAt, code }) => [createdAt, code]);
  const now = yield* Clock.currentTimeMillis;
  return {
    items: items.map((one) => {
      const { code, takes, least, from, until, most, used } = one;
      return {
        code,
        market,
        id: one.id,
        revision: one.revision,
        group: one.group,
        combineWithLists: one.combineWithLists,
        takes: "amount" in takes ? { amount: wireMoney(takes.amount, currency) } : takes,
        least: least > 0 ? wireMoney(least, currency) : null,
        from,
        until,
        most,
        used,
        standing: whyNotNow(one, now)?.is ?? "works",
      };
    }),
    nextCursor,
  } satisfies StaffOutput<"shop.codes">;
});

const changedPromotion = new Refusal({
  code: "condition",
  message:
    "Reload the promotion before editing it. To change its code, archive it and create a new promotion.",
});

export const saveCode = Effect.fnUntraced(function* (
  input: StaffInput<"shop.save_code"> | InputOf<typeof pricing, "save_promotion">,
) {
  const { sql } = yield* Database;
  const { takes, least, from, until, most } = input;
  const campaign = "id" in input ? input : null;
  const market = campaign?.market ?? "default";
  const { currency } = yield* marketById(market);
  const code = nameOfCode(input.code);
  if (!code || code.length > 50 || (from !== null && until !== null && from >= until))
    return yield* new Refusal({
      code: "invalid",
      message: "Enter a code and end the promotion after it starts.",
    });
  const row = {
    percent: "percent" in takes ? takes.percent : null,
    amount: "amount" in takes ? yield* minorOf(takes.amount, currency) : null,
    least: (yield* maybeMinor(least, currency)) ?? 0,
    starts: from,
    ends: until,
    most,
    ...(campaign && { group_id: campaign.group, combine_lists: Number(campaign.combineWithLists) }),
  };
  const isNew = "isNew" in input ? input.isNew : input.revision === 0;
  if (!isNew) {
    const expected = campaign
      ? sql`id = ${campaign.id} AND revision = ${campaign.revision}`
      : sql`1`;
    const known = yield* sql`UPDATE shop_codes SET ${sql.update(row)}, revision = revision + 1
      WHERE market = ${market} AND code = ${code} AND currency = ${currency} AND archived = 0 AND ${expected}
      RETURNING code`;
    if (known.length) return null;
    return yield* campaign
      ? changedPromotion
      : staffRefusal("not_found", forStaff.said("code.gone"));
  }
  const added = yield* sql`INSERT INTO shop_codes ${sql.insert({
    id: campaign?.id ?? crypto.randomUUID(),
    code,
    market,
    currency,
    ...row,
    created_at: yield* Clock.currentTimeMillis,
  })} ON CONFLICT DO NOTHING RETURNING code`;
  if (!added.length) return yield* staffRefusal("duplicate", forStaff.said("code.taken"));
  return null;
});

export const archivePromotion = Effect.fnUntraced(function* ({
  id,
  revision,
}: InputOf<typeof pricing, "archive_promotion">) {
  const { sql } = yield* Database;
  const archived = yield* sql`UPDATE shop_codes SET archived = 1
    WHERE id = ${id} AND revision = ${revision} RETURNING id`;
  if (!archived.length) return yield* changedPromotion;
});

export const deleteCode = Effect.fnUntraced(function* ({ code }: StaffInput<"shop.delete_code">) {
  const { sql } = yield* Database;
  const { currency } = yield* shopOfSite;
  yield* sql`UPDATE shop_codes SET archived = 1
    WHERE market = 'default' AND currency = ${currency} AND code = ${nameOfCode(code)} AND archived = 0`;
  return null;
});

const Time = Schema.NullOr(Schema.Int);
const CodeRow = Schema.Struct({
  currency: Schema.String,
  percent: Schema.NullOr(Schema.Int),
  amount: Schema.NullOr(Schema.Int),
  least: Schema.Int,
  starts: Time,
  ends: Time,
  most: Schema.NullOr(Schema.Int),
});
const readCode = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.String }));

export const codeThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { sql } = yield* Database;
  const { currency } = yield* Effect.orDie(shopOfSite);
  const code = nameOfCode(Option.getOrElse(readCode(input), () => ({ code: "" })).code);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: CodeRow,
    execute: () => sql`SELECT currency, percent, amount, least, starts, ends, most FROM shop_codes
      WHERE market = 'default' AND code = ${code} AND currency = ${currency} AND archived = 0`,
  });
  const [row] = yield* read();
  if (!row) return null;
  return {
    kind: "code",
    id: code,
    name: code,
    needs: "prices.edit",
    fields: {
      percent: { label: forStaff.said("log.percent"), value: row.percent },
      amount: {
        label: forStaff.said("log.amount"),
        value: row.amount === null ? null : wireMoney(row.amount, row.currency),
      },
      least: {
        label: forStaff.said("log.least"),
        value: row.least === 0 ? null : wireMoney(row.least, row.currency),
      },
      starts: { label: forStaff.said("log.starts"), value: timeOf(row.starts) },
      ends: { label: forStaff.said("log.ends"), value: timeOf(row.ends) },
      most: { label: forStaff.said("log.most"), value: row.most },
    },
  };
});
