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

import { findCodes, redeemed } from "../cart/code.ts";
import type { pricing, ShownPromotion } from "../contract/pricing.ts";
import { heldByOthers } from "../orders/held.ts";
import { allMarkets, marketById } from "../prices/markets.ts";
import { nameOfCode, whyNotNow } from "../rules/codes.ts";
import { forStaff } from "../texts/staff/index.ts";
import { maybeMinor, minorOf } from "./amounts.ts";
import { idIn, timeOf } from "./thing.ts";

type Input<Name extends keyof (typeof pricing)["operations"]> = InputOf<typeof pricing, Name>;
type Found = Effect.Success<ReturnType<typeof findCodes>>[number];

const show = ({ takes, least, ...one }: Found, now: number): ShownPromotion => {
  const money = (amount: number) => wireMoney(amount, one.currency);
  return {
    id: one.id,
    revision: one.revision,
    market: one.market,
    code: one.code,
    group: one.group,
    combineWithLists: one.combineWithLists,
    takes: "amount" in takes ? { amount: money(takes.amount) } : takes,
    least: least > 0 ? money(least) : null,
    from: one.from,
    until: one.until,
    most: one.most,
    used: one.used,
    standing: whyNotNow({ ...one, takes, least }, now)?.is ?? "works",
  };
};

/** Finds the codes that `whyNotNow` says this about. */
const withStanding = Effect.fnUntraced(function* (standing: Input<"promotions">["standing"]) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const isEarly = sql`coalesce(c.starts, 0) > ${now}`;
  const isOver = sql`coalesce(c.ends <= ${now}, 0)`;
  const isUsedUp = sql`coalesce(c.most <= ${redeemed(sql)} + ${yield* heldByOthers("code", "c.id", null)}, 0)`;
  switch (standing) {
    case undefined:
      return sql`1`;
    case "not_yet":
      return isEarly;
    case "over":
      return isOver;
    case "used_up":
      return sql`NOT ${isEarly} AND NOT ${isOver} AND ${isUsedUp}`;
    case "works":
      return sql`NOT ${isEarly} AND NOT ${isOver} AND NOT ${isUsedUp}`;
  }
});

export const listPromotions = Effect.fnUntraced(function* ({
  market,
  standing,
  search,
  cursor,
}: Input<"promotions">) {
  const { sql } = yield* Database;
  const among = market === undefined ? yield* allMarkets : [yield* marketById(market)];
  const listed = JSON.stringify(among.map(({ id, currency }) => [id, currency]));
  const start = nameOfCode(search);
  const rows = yield* findCodes(sql`(market, currency) IN
      (SELECT value ->> 0, value ->> 1 FROM json_each(${listed}))
      AND ${start ? sql`code >= ${start} AND code <= ${`${start}\u{10FFFF}`}` : sql`1`}
      AND ${yield* withStanding(standing)}
      AND ${afterPosition(sql, cursor, sql`(created_at, id)`, "desc")}
    ORDER BY created_at DESC, id DESC LIMIT ${pageSize + 1}`);
  const { items, nextCursor } = takePage(rows, ({ createdAt, id }) => [createdAt, id]);
  const now = yield* Clock.currentTimeMillis;
  return { items: items.map((one) => show(one, now)), nextCursor };
});

export const onePromotion = Effect.fnUntraced(function* ({ id }: Input<"promotion">) {
  const { sql } = yield* Database;
  const [found] = yield* findCodes(sql`c.id = ${id}`);
  return found ? show(found, yield* Clock.currentTimeMillis) : null;
});

const changed = staffRefusal("condition", forStaff.said("code.changed"));

/** How many uses a promotion has left at this moment. One that a buyer is paying with now is taken. */
const remainingUses = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [found] = yield* findCodes(sql`c.id = ${id}`);
  if (!found) return yield* changed;
  if (found.most === null) return null;
  const left = found.most - found.used;
  return left > 0 ? left : yield* staffRefusal("condition", forStaff.said("code.noneLeft"));
});

export const savePromotion = Effect.fnUntraced(function* (input: Input<"save_promotion">) {
  const { sql } = yield* Database;
  const { id, market, revision, takes, least, from, until, replaces } = input;
  const { currency } = yield* marketById(market);
  const code = nameOfCode(input.code);
  if (!code)
    return yield* staffRefusal("invalid", forStaff.said("code.empty"), { fields: ["code"] });
  if (from !== null && until !== null && from >= until)
    return yield* staffRefusal("invalid", forStaff.said("time.backwards"), { fields: ["until"] });
  const isCarried = replaces?.uses === "remaining";
  if (isCarried && input.most !== null)
    return yield* new Refusal({
      code: "invalid",
      message: 'Leave most null to carry the remaining uses, or say uses: "new" for another limit.',
    });
  const row = {
    percent: "percent" in takes ? takes.percent : null,
    amount: "amount" in takes ? yield* minorOf(takes.amount, currency) : null,
    least: (yield* maybeMinor(least, currency)) ?? 0,
    starts: from,
    ends: until,
    most: isCarried ? yield* remainingUses(replaces.id) : input.most,
    group_id: input.group,
    combine_lists: Number(input.combineWithLists),
  };
  if (revision > 0) {
    const known = yield* sql`UPDATE shop_codes SET ${sql.update(row)}, revision = revision + 1
      WHERE id = ${id} AND revision = ${revision} AND archived = 0
        AND market = ${market} AND currency = ${currency} AND code = ${code} RETURNING id`;
    if (!known.length) return yield* changed;
    return null;
  }
  if (replaces) yield* archivePromotion(replaces);
  const added = yield* sql`INSERT INTO shop_codes ${sql.insert({
    id,
    code,
    market,
    currency,
    ...row,
    created_at: yield* Clock.currentTimeMillis,
  })} ON CONFLICT DO NOTHING RETURNING id`;
  if (!added.length)
    return yield* staffRefusal("duplicate", forStaff.said("code.taken"), { fields: ["code"] });
  return null;
});

export const archivePromotion = Effect.fnUntraced(function* ({
  id,
  revision,
}: Input<"archive_promotion">) {
  const { sql } = yield* Database;
  const archived = yield* sql`UPDATE shop_codes SET archived = 1, revision = revision + 1
    WHERE id = ${id} AND revision = ${revision} AND archived = 0 RETURNING id`;
  if (!archived.length) return yield* changed;
});

export const promotionThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { sql } = yield* Database;
  const [found] = yield* findCodes(sql`c.id = ${idIn(input)}`);
  if (!found) return null;
  const { id, code, currency, takes, least, from, until, most, combineWithLists } = found;
  return {
    kind: "promotion",
    id,
    name: code,
    needs: "prices.edit",
    fields: {
      percent: {
        label: forStaff.said("log.percent"),
        value: "percent" in takes ? takes.percent : null,
      },
      amount: {
        label: forStaff.said("log.amount"),
        value: "amount" in takes ? wireMoney(takes.amount, currency) : null,
      },
      least: {
        label: forStaff.said("log.least"),
        value: least === 0 ? null : wireMoney(least, currency),
      },
      starts: { label: forStaff.said("log.starts"), value: timeOf(from) },
      ends: { label: forStaff.said("log.ends"), value: timeOf(until) },
      most: { label: forStaff.said("log.most"), value: most },
      combines: { label: forStaff.said("log.combines"), value: combineWithLists },
    },
  };
});
