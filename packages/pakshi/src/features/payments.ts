import { type SubscriptionRenewal, wireDate, wireMoney } from "@repo/definition/wire";
import {
  authorError,
  type Actor,
  type Problem,
  type TurnedOff,
  type Say,
  type Currency,
  type Collections,
  type IsUnion,
  type Money,
  type ValueObject,
} from "@repo/module/site";

import { currentContext } from "../calling/context.ts";
import type { NewRecords, OneNewRecord, RecordNames } from "../data/client-types.ts";
import { encodeRecord } from "../data/encode.ts";
import { followPages } from "../data/pages.ts";
import type { Language, SiteDefinition } from "../definition/site-definition.ts";
import { leadTo } from "../page/go.ts";
import type { Go } from "../page/types.ts";
import { collectionOf, languageOf, withFullNames, withOwnNames, type Scope } from "../scope.ts";
import type { NonEmpty, Opens, WrittenOpens } from "./access.ts";
import type { Calls } from "./commerce-calls.ts";

type OpenedCollections = { readonly [collection: string]: readonly string[] };

export interface Payment<
  Opened = OpenedCollections,
  For = { readonly [collection: string]: string | undefined },
  C extends Currency = Currency,
> {
  readonly id: string;
  /** Who sold it. Staff bills have "staff", and an extension has its permanent ID after "extension:". A renewal keeps the source of the subscription. */
  readonly source: "site" | "shop" | "staff" | `extension:${string}`;
  /** The order this payment belongs to, or `null` outside the shop. */
  readonly orderId: string | null;
  readonly title: string;
  readonly amount: Money<C>;
  /** "processing" means that the buyer has paid and the bank hasn't answered. It can take days. */
  readonly status: "unpaid" | "processing" | "paid" | "failed" | "refunded";
  /** What goes back, also while it is on its way. The status is "refunded" once it is everything. */
  readonly refunded: Money<C> | null;
  /** When the money arrived, or `null` until then. */
  readonly paidAt: Date | null;
  readonly buyer: { readonly name: string | null; readonly email: string };
  /** `null` for a guest. */
  readonly accountId: string | null;
  readonly opens: Opened | null;
  /** The name of the bill that it paid, as in "rest", or `null`. */
  readonly once: string | null;
  /** The record that it was for, as in `{ stays: "..." }`, or `null`. The records that it created are in `created`. */
  readonly for: For | null;
  readonly metadata: { readonly [key: string]: string };
  /** Set when the payment belongs to a subscription. */
  readonly subscription: Subscription<Opened, For, C> | null;
  /** True from the second payment of a subscription on. */
  readonly renewal: boolean;
}
/** A payment that waits for its buyer. Return it from an action, and they go there. */
export interface Started extends Go {
  readonly id: string;
  readonly url: string;
}
/** How often something comes back. A quarter is three months. */
export type Every = "week" | "month" | "quarter" | "year";
/** An agreement to pay again and again. */
export interface Subscription<
  Opened = OpenedCollections,
  For = { readonly [collection: string]: string | undefined },
  C extends Currency = Currency,
> {
  readonly id: string;
  readonly title: string;
  readonly amount: Money<C>;
  /** What the buyer may open while they pay, or `null`. */
  readonly opens: Opened | null;
  /** The record that it pays for, as in `{ lockers: "..." }`, whether it created it or not. */
  readonly for: For | null;
  readonly every: Every;
  /** The end of what is paid for. Access lasts until then, and 7 days more after a failed payment. */
  readonly paidUntil: Date;
  /** Staff paused it. Until then it opens nothing, and nothing is charged. `paidUntil` is later by as long as that. */
  readonly pausedUntil: Date | null;
  /**
   * "automatic" means Pakshi schedules debits against the buyer's authorization.
   * "by_link" means the buyer must confirm each payment. Pakshi emails a link.
   * "provider" means the provider schedules debits and retries. "enrolling" and "stopping"
   * await confirmation from the provider. "held" means a restore left automatic renewal without current buyer approval.
   * Pakshi sends no payment request and access lasts through `paidUntil`. At `manageUrl` the buyer can
   * approve it again, or ask for a payment link if the provider needs a payment for that.
   * "off" means that it was cancelled and stops at `paidUntil`. "paid" means that the last part of
   * a price is paid, so nothing more is charged and it stays for good.
   */
  readonly renewal: SubscriptionRenewal;
  /** For a price in parts, how many payments are made, as in `{ paid: 2, of: 3 }`. Otherwise `null`. */
  readonly parts: { readonly paid: number; readonly of: number } | null;
  readonly lastPaymentFailed: boolean;
  /** Where the buyer cancels or changes the card, without signing in. For Pakshi renewals they can resume before `paidUntil`. Pakshi's receipts have it too. For emails to that buyer only. */
  readonly manageUrl: string;
}
type OneRecord<S extends SiteDefinition> = {
  [N in RecordNames<S["data"]>]: { readonly [K in N]: string } & {
    readonly [K in Exclude<RecordNames<S["data"]>, N>]?: never;
  };
}[RecordNames<S["data"]>];
type OpenedFor<S extends SiteDefinition> = NonEmpty<{
  readonly [N in keyof Opens<S>]?: readonly string[];
}>;
export type PaymentOf<S extends SiteDefinition> = Payment<
  OpenedFor<S>,
  OneRecord<S>,
  CurrencyOf<S>
>;
export type SubscriptionOf<S extends SiteDefinition> = Subscription<
  OpenedFor<S>,
  OneRecord<S>,
  CurrencyOf<S>
>;
type Arrived = "processing" | "paid" | "refunded";
/** Money for a record. Of what somebody else paid, a visitor sees only the sum. */
type PaidFor<S extends SiteDefinition> = (PaymentOf<S> | PaidByAnother<CurrencyOf<S>>) & {
  readonly status: Arrived;
};
type PaidByAnother<C extends Currency = Currency> = Pick<
  Payment<unknown, unknown, C>,
  "id" | "title" | "amount" | "status" | "refunded" | "paidAt"
> & { readonly buyer: null };
export type ArrivedPayment<S extends SiteDefinition> = PaymentOf<S> & {
  readonly status: "paid" | "refunded";
  readonly paidAt: Date;
  /**
   * What went back or is on its way, oldest first. A refund that the bank refuses is part of
   * `refunded`, and it isn't here until it has gone back. A dispute that the owner wins isn't here any
   * more.
   */
  readonly refunds: readonly { readonly amount: Money<CurrencyOf<S>>; readonly at: Date }[];
};
/** A bill that nobody has paid yet. */
export interface OpenBill<C extends Currency> {
  readonly title: string;
  readonly amount: Money<C>;
  /** Where it is paid. */
  readonly url: string;
}
type CurrencyOf<S extends SiteDefinition> = S["payments"] extends { currencies: infer C }
  ? keyof C & Currency
  : never;
type PartOfPayment<C extends Currency> =
  | {
      /** Gives this one payment back, and leaves the records and the access. */ keep: true;
      amount?: never;
      once?: never;
    }
  | {
      /** Gives back a part, and leaves the records and the access. */ amount: Money<C>;
      /** Gives this part back a single time, as in `"late:" + order.id`. */ once: string;
      keep?: never;
    };
type PartOfRecord<C extends Currency> =
  | {
      /** Gives back only this much, the newest payment first. Zero keeps all the money. */ amount: Money<C>;
      /** Cancels it. */ keep: false;
      once?: never;
    }
  | {
      amount: Money<C>;
      /** They still come, as with £20 back for a cold shower. */ keep: true;
      /** Gives it back a single time, as in "shower". */ once: string;
    };
type OpensFor<S extends SiteDefinition> = S["accounts"] extends object
  ? NonEmpty<Opens<S>>
  : TurnedOff<Say<"access">>;
type PriceFields<C> = C extends { made: "content" | "single"; fields: infer F }
  ? { [K in keyof F]: F[K] extends { kind: "price" | "money" | "amount" } ? K : never }[keyof F]
  : never;
type Priced<D extends Collections> = {
  [N in keyof D]: [PriceFields<D[N]>] extends [never] ? never : N;
}[keyof D];
type EntryPrice<D extends Collections> = {
  [N in Priced<D>]: { [K in N]: D[N]["made"] extends "single" ? true : string } & {
    [K in Exclude<Priced<D>, N>]?: never;
  } & (IsUnion<PriceFields<D[N]>> extends true
      ? { field: PriceFields<D[N]> }
      : { field?: PriceFields<D[N]> });
}[Priced<D>];

type Cost<C extends Currency, Price> =
  | {
      /** Pakshi reads the published price that this visitor can see, as in `{ classes: id }`. For a single use `{ fees: true }`. With several prices, name the field, as in `{ fees: true, field: "year" }`. */
      price: Price;
      /** How many to charge for. A positive whole number, or one if omitted. */
      quantity?: number;
      /** As for a read of the entry. The visitor's saved currency takes precedence. */
      currency?: C;
      amount?: never;
    }
  | {
      /** For a donation or a price you calculate on the server. */
      amount: Money<C>;
      price?: never;
      quantity?: never;
      currency?: never;
    };

interface Sale<S extends SiteDefinition> {
  /** What the buyer reads on the payment page and the receipt. */
  title: string;
  /** What the tax office calls it, such as the SAC code `"999293"` in India. It stands on the invoice. */
  taxCode?: string;
  /** Only buyers who paid, or whose payment is on its way, come here. It gets `?payment=<id>`. Others return to the page they came from. Never put a private link's token in it: anyone who has the `url` ends up here. */
  returnTo: `/${string}`;
  /** If you know it already. Pakshi asks for what is missing. */
  buyer?: WrittenBuyer;
  /** Your own notes, which every event about this payment brings back. */
  metadata?: { readonly [key: string]: string };
  /**
   * For the payment page, the receipt and the emails. Pakshi finds it by itself: that of the page
   * that the buyer pays from, or else of their account, or else of the browser that opens the `url`.
   */
  language?: Language<S>;
}
/** A payment that happens once. */
type SellsNew<S extends SiteDefinition> = {
  /**
   * What to save once it is paid, as in `{ bookings: { classId } }`: a booking, a ticket, an entry.
   * A list saves several, all or none, and an empty list is refused. Pakshi checks `unique` and
   * `capacity` now and holds the place while the visitor pays, for about half an hour. No read shows
   * the record until the money is there. If they don't pay, the place is free again. If the
   * collection has `owned: true`, the visitor must be signed in.
   */
  creates?: NonEmpty<NewRecords<S["data"]>>;
  every?: never;
  for?: never;
  once?: Problem<"once names a bill: pass for, with the record that it is for.">;
  first?: Problem<"first is the price of the first period: pass every.">;
  times?: Problem<'times is the number of payments: pass every, as in every: "month".'>;
} & (
  | {
      /** What the buyer may open once it is paid. They must be signed in. An empty list is refused. */
      opens: OpensFor<S>;
      /** When that access ends: a season, a week. */
      until?: Date;
    }
  | { opens?: undefined; until?: Problem<"until says when access ends, so it needs opens."> }
);
interface FirstPrice<S extends SiteDefinition> {
  /**
   * What the first period costs instead of `amount`: less as an introduction, more with a fee
   * for joining, or zero for a free trial. It isn't for somebody whose new plan takes over from one
   * that still runs, also if they stopped that one. They pay `amount`. Whoever comes back later gets
   * it again, so look first whether somebody had it, as in `site.payments.all()`.
   */
  first?: Money<CurrencyOf<S>>;
  /**
   * The number of payments that make up the whole price, as in `times: 3` with `every: "month"`. `amount`
   * is one of them. After the last one nothing more is charged, and what they bought is theirs for
   * good: `opens` stays open, and a record from `creates` stays.
   */
  times?: number;
}
/**
 * A payment that comes back every week, month, quarter or year. A new one takes over from the one that pays for the
 * same record. It takes over from one without a record if it opens all that the old one does, or, when
 * it has no record itself, if the old one opens all that it does. So a bigger or a smaller plan is one
 * call. If the new one opens more, or goes to a longer period, such as from month to year, it starts now, and Pakshi takes the
 * unused time of the old one off its price. Everything else starts when what they paid for ends, also
 * a new price for the same thing.
 */
type Renews<S extends SiteDefinition> = FirstPrice<S> & {
  for?: never;
  until?: Problem<"A payment that renews has no end date. Leave every out, or cancel it later.">;
  once?: Problem<"once names a bill: pass for, with the record that it is for.">;
} & (
    | {
        every: Every;
        /** One record, such as a locker or a place in a club. Pakshi deletes it when no subscription pays for it any more. */
        creates?: OneNewRecord<S["data"]>;
        /** What the buyer may open while they pay. They must be signed in. */
        opens?: OpensFor<S>;
      }
    | {
        /** A gift or a fee that sells nothing, once or again and again. */
        every?: Every;
        first?: never;
        times?: never;
        creates?: never;
        opens?: never;
      }
  );
/** In a page, the visitor pays for a record of their own. */
type OnlyOwned<S extends SiteDefinition> = {
  readonly [N in keyof S["data"]]?: S["data"][N] extends { readonly owned: true }
    ? unknown
    : Problem<`${N & string} has no owner, so only the business starts a payment for its records. Use site.system.payments.start.`>;
};
/** Money for a record that exists. */
type ForRecord<S extends SiteDefinition, A extends Actor> = {
  /**
   * The record, as in `{ stays: stay.id }`. Refunding it gives this back too. In a page, only its
   * owner can name it. `site.system` starts it for anybody else, and anybody can pay at the `url`.
   */
  for: OneRecord<S> & (A extends "visitor" ? OnlyOwned<S> : unknown);
  creates?: Problem<"for is a record that exists. Start another payment to create one.">;
  until?: never;
} & (
  | (FirstPrice<S> & {
      /**
       * A payment for it that comes back. The record stays when the subscription is over, unless a
       * subscription created it. If the record has `owned: true`, only its owner can pay, signed in.
       * Somebody who pays two fees has two records. Until the buyer agrees, starting it again keeps the
       * `url` and takes the new terms, as with a bill.
       */
      every: Every;
      /** What the buyer may open while they pay. They must be signed in. */
      opens?: OpensFor<S>;
      times?: undefined;
      once?: Problem<"A subscription has no name: a new one for the same record takes over from the old one. Pass times as well for a price in parts.">;
    })
  | (FirstPrice<S> & {
      /** A price for it in parts, such as a year in a stable. The record stays also if the buyer stops. */
      every: Every;
      times: number;
      opens?: OpensFor<S>;
      /**
       * Its name within the record, as in "stable:2027". Under one name it is sold a single time, whole
       * or in parts. Starting it again leads to the plan while it runs, and to `returnTo` once it is paid.
       */
      once: string;
    })
  | {
      /**
       * A bill, paid once: the rest of a price, a repair, something broken. This is its name within the
       * record, as in "rest" or "repair:2027-06-01". Until it is paid, starting it again keeps the
       * `url` and takes the new amount. After that, `url` is `returnTo`. The `url` works in an email for
       * as long as the record is there. If the buyer's email changes, it is a new one and the old one
       * closes. Leaving
       * the email out changes nothing. If somebody else starts it again in a page, it stays with whoever
       * it was for.
       */
      once: string;
      every?: never;
      first?: Problem<"first is the price of the first period: pass every, not once.">;
      times?: Problem<"times is the number of payments: pass every, not once.">;
      opens?: Problem<"A bill opens nothing. Sell the access by itself, or use site.system.access.give when it is paid.">;
    }
);
export interface Payments<S extends SiteDefinition, A extends Actor> {
  /**
   * Reads `price` when you start the payment and keeps it while the buyer pays. A missing, unpublished
   * or private price the visitor cannot read is "not_found". For a donation pass `amount`.
   * Send the visitor to `url`. Starting again replaces an open payment with the new terms.
   * With nothing to pay, `url` is `returnTo`: the amount is zero,
   * or a sale that only `opens` things opens nothing that they don't have for good, or they already
   * have a subscription with the same record or access, amount and period. A gift is always charged.
   * If they own it but still pay for a bigger plan, `url` is a page that offers to stop that plan. A
   * sale that `creates` something for nothing needs an email, from the account or from `buyer`. From
   * `site.system`, the buyer signs in at the `url` if they must. Refusals: "invalid", also for
   * a zero amount with `every`, "cannot_pay" while the live site has no keys of the payment provider or its account doesn't take the currency,
   * and from `creates` "duplicate" and "full".
   */
  start(
    payment: Sale<S> &
      Cost<CurrencyOf<S>, EntryPrice<S["data"]>> &
      (SellsNew<S> | Renews<S> | ForRecord<S, A>),
  ): Promise<Started>;
  /**
   * `site` finds what the visitor bought. For a payment they made for someone else, the result
   * omits `buyer`. `site.system` can look up payments for any buyer. Only the extension that
   * started an extension payment can look it up here.
   */
  get(
    id: string,
  ): Promise<PaymentOf<S> | (A extends "visitor" ? PaidByAnother<CurrencyOf<S>> : never) | null>;
  /**
   * The money for this record that arrived or is on its way, with renewals, oldest first. Take
   * `refunded` off when you add it up. In a page, for a record of the visitor's own, what somebody else
   * paid is there without its `buyer`. For any other record, only what the visitor bought.
   */
  list(
    record: OneRecord<S>,
  ): Promise<
    readonly (A extends "visitor" ? PaidFor<S> : PaymentOf<S> & { readonly status: Arrived })[]
  >;
  /**
   * Payments received from `from` up to but excluding `until`, oldest first. Omit both for all dates.
   * The site and each extension list only their own sales. A visitor sees only what they paid.
   * The business can include every buyer or filter by account. Free sales have a zero amount.
   * Each refund has its own date, so a monthly report can include refunds of older payments.
   */
  all(
    options?: { from?: Date; until?: Date } & (A extends "visitor"
      ? { accountId?: Problem<"site finds only what the visitor paid. Remove accountId."> }
      : { accountId?: string }),
  ): AsyncIterable<ArrivedPayment<S>>;
  /** The bills for this record that are still open, each with the `url` where it is paid. In a page, those for a record of the visitor's own, and those that they started. A bill isn't here while the buyer may have paid it and the provider hasn't answered, so an empty list doesn't prove that all is paid: `list` has what is. */
  bills(record: OneRecord<S>): Promise<readonly OpenBill<CurrencyOf<S>>[]>;
  /**
   * `refund({ bookings: booking.id })` cancels a record. It removes the record and those that go with
   * it, and gives back all that was paid for them. If nothing was, it only removes them. If a
   * subscription pays for it, that is over, and of its payments only the last goes back.
   * With `{ amount, keep: false }` it cancels the same way and gives back only this much. With
   * `{ amount, keep: true, once }` it gives back this much, and nothing is removed and nothing ends.
   *
   * `refund(payment.id)` gives back one payment, ends the access it gave and cancels every record that
   * it created, as above. This cancels an order of several records. For a payment of a subscription, it
   * gives back that period only, and is "invalid" if that would take other payments back with it. If that is the one that runs now, the subscription is over. A
   * record that a subscription created is then cancelled, and one that was there before stays. With `keep: true` or `{ amount, once }`, it gives back money and nothing else.
   *
   * Places are free at once. The money follows, and staff see it in Studio if a bank refuses. Safe to
   * repeat. Refusals: "invalid" for another currency, for more than is left, and for one record of
   * several that were bought together, without an `amount`. In a page, it gives back only what the visitor
   * paid, and cancels only a record of their own, or one without an owner that they bought. Any other
   * is "not_found".
   */
  refund<const W extends string | OneRecord<S>>(
    paymentOrRecord: W,
    options?: [W] extends [string]
      ? PartOfPayment<CurrencyOf<S>>
      : [W] extends [object]
        ? PartOfRecord<CurrencyOf<S>>
        : Problem<"Pass a payment ID or a record, not either. They take different options.">,
  ): Promise<void>;
  /** The visitor's subscriptions, or with `site.system` those of one account. It leaves out those that are over, and what an extension sold. */
  subscriptions(
    ...of: A extends "visitor" ? [] : [of: { accountId: string }]
  ): Promise<readonly SubscriptionOf<S>[]>;
  /** Requests cancellation. Provider schedules return "stopping" until confirmed. Paid access lasts until `paidUntil`. A visitor can only stop their own: any other is "not_found". */
  cancel(subscriptionId: string): Promise<SubscriptionOf<S>>;
}

interface WrittenPrice {
  readonly field?: string;
  readonly [name: string]: string | true | undefined;
}

export type WrittenSale = Cost<Currency, WrittenPrice> & {
  readonly title: string;
  readonly taxCode?: string;
  readonly returnTo: string;
  readonly buyer?: WrittenBuyer;
  readonly metadata?: { readonly [key: string]: string };
  readonly creates?: {
    readonly [collection: string]: ValueObject | readonly ValueObject[] | undefined;
  };
  readonly opens?: WrittenOpens;
  readonly until?: Date;
  readonly every?: Every;
  readonly times?: number;
  readonly first?: Money;
  readonly for?: WrittenRecord;
  readonly once?: string;
  readonly language?: string;
};
type BusinessBuyer = Extract<
  Calls["invoices.get"]["output"]["document"]["buyer"],
  { kind: "business" }
>;

interface WrittenBuyer {
  /** The contact who receives the receipt. */
  readonly name?: string;
  readonly email?: string;
  /** For an individual invoice and regional taxes. A country and state such as `{ country: "IN", region: "MH" }` are enough for Indian GST. */
  readonly address?: WrittenAddress;
  /** Bill a business for this purchase and its renewals. Use the number names from `site.system.invoices.country` for the billing address. */
  readonly billing?: {
    /** The legal name of the business. */
    readonly name: string;
    readonly address: WrittenAddress & { readonly line1: string };
    readonly taxNumber?: NonNullable<BusinessBuyer["taxNumber"]>;
    readonly otherNumbers?: BusinessBuyer["otherNumbers"];
  };
}

interface WrittenAddress {
  readonly country: string;
  readonly region?: string;
  readonly line1?: string;
  readonly line2?: string;
  readonly city?: string;
  readonly postcode?: string;
}
const placeOf = ({ country, ...parts }: WrittenAddress) => ({
  line1: "",
  line2: "",
  city: "",
  region: "",
  postcode: "",
  ...parts,
  country,
});

/** One record, such as `{ stays: stay.id }`. */
export interface WrittenRecord {
  readonly [collection: string]: string | undefined;
}
export interface WrittenTime {
  readonly from?: Date;
  readonly until?: Date;
  readonly accountId?: string;
}
export interface WrittenRefund {
  readonly amount?: Money;
  readonly keep?: boolean;
  readonly once?: string;
}

function costOf(scope: Scope, sale: WrittenSale) {
  if (!sale.price) return wireMoney(sale.amount.minorUnits, sale.amount.currency);
  const { field, ...entry } = sale.price;
  const names = withFullNames(scope, entry);
  return {
    entry: Object.fromEntries(
      Object.entries(names).map(([name, id]) => [name, id === true ? name : id]),
    ),
    field: field ?? null,
    quantity: sale.quantity ?? 1,
    ...(sale.currency !== undefined && { currency: sale.currency }),
    language: languageOf(scope, sale.language),
  };
}

export function paymentsClient(scope: Scope) {
  const { ask } = scope;

  function encodeNewRecords(creates: NonNullable<WrittenSale["creates"]>, files: File[]) {
    const lists = Object.entries(creates).flatMap(([name, records]) => {
      if (!records) return [];
      const { fields } = collectionOf(scope, name);
      const encoded = [records]
        .flat()
        .map((record) => encodeRecord(fields, record, { name, files }));
      return [[name, encoded] as const];
    });
    return withFullNames(scope, Object.fromEntries(lists));
  }

  return {
    async start(sale: WrittenSale): Promise<Started> {
      const files: File[] = [];
      const { title, returnTo, buyer = {}, metadata = {}, creates, opens, until } = sale;
      const input = {
        title,
        taxCode: sale.taxCode ?? null,
        amount: costOf(scope, sale),
        returnTo,
        cameFrom: currentContext().page,
        buyer: {
          name: buyer.name ?? null,
          email: buyer.email ?? null,
          place: buyer.address ? placeOf(buyer.address) : null,
          ...(buyer.billing && {
            billing: {
              kind: "business" as const,
              name: buyer.billing.name,
              place: placeOf(buyer.billing.address),
              taxNumber: buyer.billing.taxNumber ?? null,
              otherNumbers: buyer.billing.otherNumbers ?? [],
            },
          }),
        },
        metadata,
        creates: creates ? encodeNewRecords(creates, files) : null,
        opens: opens ? withFullNames(scope, opens) : null,
        until: until ? wireDate(until) : null,
        every: sale.every ?? null,
        times: sale.times ?? null,
        first: sale.first ? wireMoney(sale.first.minorUnits, sale.first.currency) : null,
        for: sale.for ? withFullNames(scope, sale.for) : null,
        once: sale.once ?? null,
        language: sale.language ?? null,
      };
      return leadTo(await ask("payments.start", input, files));
    },
    async get(id: string) {
      const payment = await ask("payments.get", { id });
      return payment && forWhoeverAsks(scope, payment);
    },
    async list(record: WrittenRecord): Promise<readonly (Payment | PaidByAnother)[]> {
      const payments = await ask("payments.list", {
        record: withFullNames(scope, record),
      });
      return payments.map((payment) => forWhoeverAsks(scope, payment));
    },
    all: ({ from, until, accountId }: WrittenTime = {}) =>
      followPages(async (cursor) => {
        const { items, nextCursor } = await ask("payments.all", {
          from: from ? wireDate(from) : null,
          until: until ? wireDate(until) : null,
          accountId: accountId ?? null,
          cursor,
        });
        return { items: items.map((payment) => paymentForOwner(scope, payment)), nextCursor };
      }),
    bills: async (record: WrittenRecord): Promise<readonly OpenBill<Currency>[]> =>
      ask("payments.bills", {
        record: withFullNames(scope, record),
      }),
    refund: async (
      paymentOrRecord: string | WrittenRecord,
      { amount, keep, once }: WrittenRefund = {},
    ) =>
      ask("payments.refund", {
        ...(paymentOrRecord instanceof Object
          ? { record: withFullNames(scope, paymentOrRecord), payment: null }
          : { record: null, payment: paymentOrRecord }),
        amount: amount ? wireMoney(amount.minorUnits, amount.currency) : null,
        keep: keep ?? null,
        once: once ?? null,
      }),
    async subscriptions(options?: { readonly accountId: string }) {
      if (scope.actor === "business" && !options)
        throw authorError("site.system has no visitor. Pass { accountId }.");
      const subscriptions = await ask("payments.subscriptions", {
        accountId: options?.accountId ?? null,
      });
      return subscriptions.map((subscription) => subscriptionForOwner(scope, subscription));
    },
    async cancel(subscriptionId: string) {
      const subscription = await ask("payments.cancel", { id: subscriptionId });
      return subscriptionForOwner(scope, subscription);
    },
  };
}

export const subscriptionForOwner = (scope: Scope, subscription: Subscription) => ({
  ...subscription,
  opens: withOwnNames(scope, subscription.opens),
  for: withOwnNames(scope, subscription.for),
});

const forWhoeverAsks = (scope: Scope, payment: Payment | PaidByAnother) =>
  "opens" in payment ? paymentForOwner(scope, payment) : payment;

/** An extension sees its collections without its own name in front of them. */
export const paymentForOwner = <P extends Payment>(scope: Scope, payment: P) => ({
  ...payment,
  opens: withOwnNames(scope, payment.opens),
  for: withOwnNames(scope, payment.for),
  subscription: payment.subscription && subscriptionForOwner(scope, payment.subscription),
});
