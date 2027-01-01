import { Accounts } from "@repo/accounts";
import { readPlace } from "@repo/addresses";
import { placeForm } from "@repo/addresses/world";
import { chooseLanguage } from "@repo/data";
import { exact, moneyOf } from "@repo/definition/numbers/server";
import { newSecret } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  Database,
  hash,
  Refusal,
  staffReader,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import { closeUnpaid, isSettled } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { explainCode } from "../cart/explain-code.ts";
import { check, completed } from "../checkout/answers.ts";
import { sayNone } from "../checkout/no-delivery.ts";
import { draftOf } from "../checkout/pay.ts";
import { quoteFor } from "../checkout/quote.ts";
import type { orders } from "../contract/orders.ts";
import { inLanguage, listDeliveries } from "../delivery/rows.ts";
import { orderUrl } from "../order-page/url.ts";
import { carryOut } from "../orders/carry-out.ts";
import { draftStatus } from "../orders/draft-payment.ts";
import { checkDeposit } from "../orders/funding.ts";
import { endHolds } from "../orders/holds.ts";
import { describe } from "../orders/paying.ts";
import { costOf, itemsIn, orderById, writePreviousQuote } from "../orders/rows.ts";
import { checkOpen, marketById } from "../prices/markets.ts";
import { findVariants } from "../prices/variants.ts";
import { nameOfCode } from "../rules/codes.ts";
import { amountOf } from "../rules/totals.ts";
import { forStaff } from "../texts/staff/index.ts";
import { orderChanged, canDraft } from "./refuse.ts";

type Input = InputOf<typeof orders, "save_draft">;
type Draft = (typeof orders)["operations"]["draft"]["output"]["Type"];
type Key = InputOf<typeof orders, "review_draft">;

const expired = staffRefusal("condition", forStaff.said("draft.expired"));

export const draftChoices = Effect.fn("orders.draftChoices")(function* ({
  language,
  market,
  search,
  cursor,
}: InputOf<typeof orders, "draft_choices">) {
  yield* canDraft;
  yield* checkOpen(market);
  const [first] = (yield* Call).release.definition.languages;
  const { items, nextCursor } = yield* findVariants({ market, search, cursor, limit: 50 });
  const ways = yield* listDeliveries(yield* marketById(market));
  return {
    items: items.map(({ variant, product, title, options, price }) => ({
      variant,
      product,
      title,
      options,
      price,
    })),
    nextCursor,
    deliveries: ways.map(({ id, name, collects }) => ({
      id,
      name: inLanguage(name, language, first),
      collects,
    })),
  };
});

const totals = (currency: string, total: number, deposit: number | null, payBy: Input["payBy"]) => {
  const now = payBy === "cash" ? 0 : (deposit ?? total);
  return {
    total: wireMoney(total, currency),
    dueNow: wireMoney(now, currency),
    dueLater: moneyOf(total, currency).minus(moneyOf(now, currency)).wire,
  };
};

const readDraft = Effect.fnUntraced(function* (id: string) {
  yield* canDraft;
  const found = yield* describe(id);
  if (!found?.order.staff_draft)
    return yield* staffRefusal("not_found", forStaff.said("order.none"));
  const { order, lines } = found;
  const { currency, draft_deposit: deposit, pay_by: payBy, payment_id: payment } = order;
  const { total, delivery, discount, fee, tax } = costOf(lines);
  const money = (amount: number) => wireMoney(amount, currency);
  const { state, url, heldUntil } = yield* draftStatus(order);
  const draft = {
    id,
    revision: order.revision,
    state,
    url,
    heldUntil,
    payment,
    language: order.language,
    market: order.market,
    accountId: order.account_id,
    name: order.name ?? "",
    email: order.email ?? "",
    phone: order.phone,
    address: order.address ?? {
      country: order.country ?? "",
      line1: "",
      line2: "",
      city: "",
      region: "",
      postcode: "",
    },
    delivery: order.delivery_id ?? "",
    payBy,
    code: order.code,
    deposit,
    previous: order.draft_previous,
    quote: {
      lines: itemsIn(lines).map(
        ({
          variant,
          title,
          options,
          note,
          quantity,
          price,
          value,
          quoted_waiting: waiting,
          quoted_comes_on: comesOn,
        }) => ({
          waiting,
          comesOn,
          variant: variant ?? "",
          title,
          options,
          note,
          quantity,
          price: money(price),
          gross: money(amountOf({ price, quantity })),
          total: money(value),
        }),
      ),
      delivery: {
        name: delivery.title,
        price: money(delivery.price),
        collects: order.collects,
        location: order.delivery_location,
      },
      code: order.code,
      discount: money(order.promotion_discount),
      rounding: money(exact(discount).minus(order.promotion_discount).units),
      fee: money(fee?.price ?? 0),
      tax: tax === null ? null : money(tax),
      ...totals(currency, total, deposit, payBy),
    },
  } satisfies Draft;
  return { order, draft };
});

export const getDraft = Effect.fn("orders.draft")(function* ({ id }: { readonly id: string }) {
  return (yield* readDraft(id)).draft;
});

const checkBuyer = Effect.fnUntraced(function* ({
  accountId,
  email,
}: Pick<Input, "accountId" | "email">) {
  if (accountId === null) return;
  const accounts = yield* Accounts;
  const buyer = (yield* accounts.describe([accountId])).get(accountId);
  if (
    buyer?.email?.toLowerCase() !== email.trim().toLowerCase() ||
    !(yield* accounts.canSignIn(accountId))
  )
    return yield* staffRefusal("invalid", forStaff.said("draft.buyer"), {
      fields: ["accountId", "email"],
    });
});

const priceDraft = Effect.fnUntraced(function* (input: Input) {
  const { id, language, market, code, accountId, items, payBy, deposit, phone, address } = input;
  const reader = yield* staffReader;
  const form = placeForm(address.country, reader);
  if (!form) return yield* staffRefusal("invalid", forStaff.said("order.address"));
  const typed = completed(
    {
      ...address,
      name: input.name,
      email: input.email,
      phone: phone ?? "",
      delivery: input.delivery,
      payBy,
    },
    {},
  );
  const { place } = readPlace(form, typed);
  const selection = {
    order: id,
    accountId,
    items,
    market,
    deposit,
    code: code ? nameOfCode(code) : null,
  };
  const quote = yield* quoteFor(selection, { id, language }, place);
  if (!quote.market.countries.includes(place.country))
    return yield* staffRefusal("invalid", forStaff.said("draft.market"), { fields: ["address"] });
  if (quote.code.problem)
    return yield* new Refusal({
      code: "condition",
      message: yield* explainCode(quote.code.problem, quote.currency, reader),
      fields: ["code"],
    });
  const checked = check(typed, quote, form, null, reader);
  if ("mistakes" in checked) {
    const fields = Object.keys(checked.mistakes);
    if (!fields.length) return yield* staffRefusal("condition", sayNone(quote, reader));
    return yield* staffRefusal("invalid", { lines: Object.values(checked.mistakes) }, { fields });
  }
  const { answers } = checked;
  const { delivery } = answers;
  if (
    delivery.id !== input.delivery ||
    answers.payBy !== payBy ||
    (payBy === "online" && !quote.online && delivery.total > 0)
  )
    return yield* staffRefusal("condition", forStaff.said("draft.delivery"));
  const cash = payBy === "cash" ? delivery.cash : null;
  const { seen, total, tax } = cash ?? delivery;
  if (deposit !== null && payBy === "cash")
    return yield* staffRefusal("invalid", forStaff.said("draft.deposit"), { fields: ["deposit"] });
  if (deposit !== null)
    yield* checkDeposit(quote.currency, total, deposit).pipe(
      Effect.mapError((error) =>
        error._tag === "Refusal" && error.code === "invalid"
          ? staffRefusal("invalid", error.says ?? forStaff.said("draft.deposit"), {
              fields: ["deposit"],
            })
          : error,
      ),
    );
  const money = (amount: number) => wireMoney(amount, quote.currency);
  const current = {
    lines: quote.things.map(
      ({ variant, title, options, note, quantity, price, waiting, comesOn }, index) => ({
        waiting,
        comesOn,
        variant,
        title,
        options,
        note,
        quantity,
        price: money(price),
        gross: money(amountOf({ price, quantity })),
        total: money((cash?.lines ?? quote.lines)[index] ?? 0),
      }),
    ),
    delivery: {
      name: delivery.name,
      price: money(delivery.price),
      collects: delivery.collects,
      location: delivery.location,
    },
    code: quote.code.name,
    discount: money(quote.discount),
    rounding: money(cash?.odd ?? 0),
    fee: money(cash?.fee ?? 0),
    tax: tax === null ? null : money(tax),
    ...totals(quote.currency, total, deposit, payBy),
  } satisfies Draft["quote"];
  return { quote, answers, seen, current };
});

const editable = Effect.fnUntraced(function* ({ id, revision }: Key) {
  const order = yield* orderById(id);
  if (
    !order?.staff_draft ||
    order.status !== "draft" ||
    order.revision !== revision ||
    (order.draft_confirmation !== null && (yield* draftStatus(order)).state !== "expired")
  )
    return yield* orderChanged;
  return order;
});

const settleDraft = Effect.fnUntraced(function* (payment: string | null) {
  if (payment && !(yield* isSettled(payment)))
    return yield* staffRefusal("condition", forStaff.said("draft.checking"));
});

function previousQuote({ previous, quote }: Draft, current: Draft["quote"]) {
  if (previous && !Equal.equals(previous, current)) return previous;
  return Equal.equals(quote, current) ? null : quote;
}

export const saveDraft = Effect.fn("orders.saveDraft")(function* (input: Input) {
  yield* canDraft;
  const { id, revision, accountId, deposit } = input;
  const known = revision === 0 ? null : yield* editable(input);
  yield* checkBuyer(input);
  const language = yield* chooseLanguage(input.language);
  const { quote, answers, current } = yield* priceDraft({ ...input, language });
  if (known) yield* settleDraft(known.payment_id);
  return yield* transaction(
    Effect.gen(function* () {
      const { sql } = yield* Database;
      yield* checkBuyer(input);
      const previous = revision === 0 ? null : yield* editable(input);
      const before = previous && previousQuote(yield* getDraft({ id }), current);
      if (previous?.payment_id) yield* closeUnpaid(previous.payment_id);
      const link = previous && !previous.payment_id ? previous.link : newSecret(20);
      const page = yield* orderUrl({ link, language });
      const fields = {
        language,
        account_id: accountId,
        draft_deposit: deposit,
        draft_confirmation: null,
        draft_previous: before && writePreviousQuote(before),
        payment_id: null,
        deposit: null,
        link,
        return_to: page.pathname + page.search,
      };
      if (previous) {
        yield* sql`UPDATE shop_orders SET ${sql.update(fields)} WHERE id=${id}`;
      } else {
        const inserted = yield* sql`INSERT INTO shop_orders ${sql.insert({
          id,
          ...fields,
          secret: newSecret(20),
          staff_draft: 1,
          status: "draft",
          came_from: "/",
          currency: quote.currency,
          updated_at: yield* Clock.currentTimeMillis,
        })} ON CONFLICT(id) DO NOTHING RETURNING id`;
        if (!inserted.length) return yield* orderChanged;
      }
      const order = yield* orderById(id);
      if (!order) return yield* orderChanged;
      yield* carryOut(yield* draftOf(order, quote, answers));
      return yield* getDraft({ id });
    }),
  );
});

export const review = Effect.fnUntraced(function* ({ id, revision }: Key) {
  const { draft, order } = yield* readDraft(id);
  if (draft.revision !== revision) return yield* orderChanged;
  if (draft.state === "expired") return yield* expired;
  if (draft.state !== "held") return yield* orderChanged;
  const priced = yield* priceDraft({ ...draft, items: draft.quote.lines });
  const confirmation = yield* hash(
    priced.seen,
    String(revision),
    JSON.stringify(draft.deposit),
    JSON.stringify(priced.current),
  );
  const before = previousQuote(draft, priced.current);
  return {
    ...priced,
    comparison: {
      saved: before ?? draft.quote,
      current: priced.current,
      changed: before !== null || order.quote_id !== priced.seen,
      confirmation,
    },
  };
});

export const reviewDraft = Effect.fn("orders.reviewDraft")(function* (key: Key) {
  return (yield* review(key)).comparison;
});

export const confirmDraft = Effect.fnUntraced(function* (
  key: Key,
  checked: Effect.Success<ReturnType<typeof review>>,
) {
  const order = yield* editable(key);
  if (order.held_until === null || order.held_until <= (yield* Clock.currentTimeMillis))
    return yield* expired;
  yield* checkBuyer({ accountId: order.account_id, email: checked.answers.email });
  const { sql } = yield* Database;
  yield* carryOut([
    ...(yield* draftOf(order, checked.quote, checked.answers)),
    sql`UPDATE shop_orders SET draft_previous=NULL, draft_confirmation=${checked.comparison.confirmation} WHERE id=${order.id}`,
  ]);
});

export const cancelDraft = Effect.fn("orders.cancelDraft")(function* ({ id, revision }: Key) {
  const { order } = yield* readDraft(id);
  if (order.status !== "draft" || order.revision !== revision) return yield* orderChanged;
  yield* settleDraft(order.payment_id);
  yield* transaction(
    Effect.gen(function* () {
      const { sql } = yield* Database;
      if ((yield* orderById(id))?.revision !== revision) return yield* orderChanged;
      if (order.payment_id) yield* closeUnpaid(order.payment_id);
      const now = yield* Clock.currentTimeMillis;
      yield* carryOut([
        ...(yield* endHolds(id)),
        sql`UPDATE shop_orders SET draft_previous=NULL, status='cancelled',cancelled_at=${now},updated_at=${now} WHERE id=${id}`,
      ]);
    }),
  );
});
