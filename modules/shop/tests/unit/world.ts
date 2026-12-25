import {
  documentLine,
  numbered,
  totalsOfDocument,
  type Document,
  type DocumentLine,
  type Series,
} from "@repo/invoices/rules";
import { taxTotal } from "@repo/invoices/rules";

import {
  allow,
  bill,
  booksOf,
  credit,
  drop,
  kept,
  owed,
  owedFor,
  piecesOf,
  type Pool,
} from "../../src/rules/books.ts";
import { mulDiv, sum } from "../../src/rules/money.ts";
import {
  afterParcel,
  afterReturn,
  cameBack,
  dueOf,
  isOpen,
  reserved,
  toBill,
  toSend,
  unbilledAndPaid,
  unitsIn,
  type MoneyOf,
  type Order,
  type OrderLine,
  type Parcel,
  type ParcelState,
  type Return,
} from "../../src/rules/order.ts";
import type { PricedLine } from "../../src/rules/price.ts";

/*
 * A shop in memory: what the real module keeps in tables, with each step that staff, buyers, banks,
 * couriers and the clock can take. A step that isn't allowed returns `false` and changes nothing.
 */

export interface Refund {
  readonly id: string;
  readonly amount: number;
  state: "pending" | "done" | "failed";
  readonly by: "us" | "outside";
}

export interface Payment {
  readonly id: string;
  readonly orderId: string;
  readonly way: "online" | "cod" | "bank";
  /** The parcel whose courier collects it. A courier's report and staff mark this same row. */
  readonly parcelId: string | null;
  readonly asked: number;
  paid: number;
  /** "void" was recorded by mistake. It stays visible and counts for nothing. */
  state: "unpaid" | "paid" | "closed" | "void";
  readonly refunds: Refund[];
}

interface CreditEntry {
  readonly account: string;
  /** Above zero adds to the account. */
  readonly amount: number;
  readonly orderId: string | null;
  readonly reason: "issued" | "redeemed" | "refund";
}

/** What a draft keeps for its buyer while they pay. It ends with the draft. */
export interface Hold {
  readonly orderId: string;
  readonly kind: "stock" | "code" | "card";
  /** "variant@location", the code, or the credit account. */
  readonly key: string;
  readonly amount: number;
}

interface Facts {
  readonly location: string;
  readonly series: string;
  readonly cod: boolean;
  /** The smallest amount that a courier collects, such as a whole rupee. */
  readonly cashUnit: number;
  readonly day: string;
  readonly code: string | null;
}

export interface World {
  readonly orders: Map<string, Order>;
  readonly facts: Map<string, Facts>;
  readonly payments: Payment[];
  readonly documents: Document[];
  readonly series: Map<string, Series>;
  /** By "variant@location". */
  readonly onHand: Map<string, number>;
  readonly moves: { readonly key: string; readonly by: number; readonly reason: string }[];
  readonly credit: CreditEntry[];
  readonly holds: Hold[];
  /** How many placed orders used each code, how many of them paid late, and how many may use it. */
  readonly used: Map<string, number>;
  readonly usedLate: Map<string, number>;
  readonly limits: Map<string, number>;
  /** Shelves where something happened that can leave an order without its stock: a count, a loss, late money. */
  readonly short: Set<string>;
  now: number;
  lastNumber: number;
  next: number;
}

export const newWorld = (): World => ({
  orders: new Map(),
  facts: new Map(),
  payments: [],
  documents: [],
  series: new Map(),
  onHand: new Map(),
  moves: [],
  credit: [],
  holds: [],
  used: new Map(),
  usedLate: new Map(),
  limits: new Map(),
  short: new Set(),
  now: 0,
  lastNumber: 1000,
  next: 1,
});

/** How long a draft keeps what it holds. */
export const HOLD = 30;

const newId = (world: World, of: string) => `${of}-${world.next++}`;

const orderOf = (world: World, id: string) => {
  const order = world.orders.get(id);
  if (!order) throw new Error(`There is no order ${id}.`);
  return order;
};

const factsOf = (world: World, id: string) => {
  const facts = world.facts.get(id);
  if (!facts) throw new Error(`There is no order ${id}.`);
  return facts;
};

const withLine = (order: Order, lineId: string, change: (line: OrderLine) => OrderLine): Order => ({
  ...order,
  lines: order.lines.map((line) => (line.id === lineId ? change(line) : line)),
});

const lineOf = (order: Order, lineId: string) => order.lines.find((line) => line.id === lineId);

export const balanceOf = (world: World, account: string) =>
  sum(world.credit.filter((entry) => entry.account === account).map((entry) => entry.amount));

export const refundable = (payment: Payment) =>
  payment.paid -
  sum(payment.refunds.filter((refund) => refund.state !== "failed").map((refund) => refund.amount));

export function moneyOf(world: World, orderId: string): MoneyOf {
  const payments = world.payments.filter((payment) => payment.orderId === orderId);
  const entries = world.credit.filter((entry) => entry.orderId === orderId);
  return {
    paid: sum(payments.map((payment) => payment.paid)),
    back: sum(payments.map((payment) => payment.paid - refundable(payment))),
    creditUsed: -sum(
      entries.filter((entry) => entry.reason === "redeemed").map((entry) => entry.amount),
    ),
    creditGiven: sum(
      entries.filter((entry) => entry.reason === "refund").map((entry) => entry.amount),
    ),
  };
}

export const dueNow = (world: World, orderId: string) =>
  dueOf(orderOf(world, orderId), moneyOf(world, orderId));

const isLive = (world: World, hold: Hold) => {
  const order = world.orders.get(hold.orderId);
  return order?.status === "draft" && order.heldUntil !== null && world.now < order.heldUntil;
};

export const heldOf = (world: World, kind: Hold["kind"], key: string, except?: string) =>
  sum(
    world.holds
      .filter(
        (hold) =>
          hold.kind === kind && hold.key === key && hold.orderId !== except && isLive(world, hold),
      )
      .map((hold) => hold.amount),
  );

/** What is asked of the buyer and not answered yet, with the cash that couriers are to collect. */
export const askedOf = (world: World, orderId: string) =>
  sum(
    world.payments
      .filter((one) => one.orderId === orderId && one.state === "unpaid")
      .map((one) => one.asked),
  );

// ---------------------------------------------------------------- stock

const keyOf = (variantId: string, location: string) => `${variantId}@${location}`;

function move(world: World, key: string, by: number, reason: string) {
  world.onHand.set(key, (world.onHand.get(key) ?? 0) + by);
  world.moves.push({ key, by, reason });
}

const everyLine = (world: World) =>
  [...world.orders.values()].flatMap((order) =>
    order.lines.flatMap((line) =>
      line.variantId === null || line.giftCard
        ? []
        : [{ order, line, key: keyOf(line.variantId, factsOf(world, order.id).location) }],
    ),
  );

const keysOf = (world: World, order: Order, lineIds?: readonly string[]) =>
  everyLine(world)
    .filter((one) => one.order.id === order.id && (!lineIds || lineIds.includes(one.line.id)))
    .map((one) => one.key);

const mayBeShort = (world: World, keys: readonly string[]) =>
  keys.forEach((key) => world.short.add(key));

export const packedAt = (world: World, key: string) =>
  sum(
    everyLine(world)
      .filter((one) => one.key === key)
      .map(({ order, line }) => unitsIn(order, line.id, ["packed"])),
  );

/** What can still be promised to a new buyer: the shelf, less what orders reserve and what drafts hold. */
const freeAt = (world: World, key: string) =>
  (world.onHand.get(key) ?? 0) -
  sum(
    everyLine(world)
      .filter((one) => one.key === key)
      .map(({ order, line }) => reserved(order, line)),
  ) -
  heldOf(world, "stock", key);

/** Goods arrive, or a count finds another number. A shelf can't hold less than what is packed on it. */
export function changeStock(world: World, key: string, by: number, reason: string) {
  if ((world.onHand.get(key) ?? 0) + by < packedAt(world, key)) return false;
  move(world, key, by, reason);
  if (by < 0) world.short.add(key);
  return true;
}

// ---------------------------------------------------------------- documents

function issue(world: World, order: Order, kind: Document["kind"], lines: readonly DocumentLine[]) {
  const said = lines.filter((line) => line.quantity > 0 || line.gross > 0);
  if (!said.length) return;
  const { series: prefix, day } = factsOf(world, order.id);
  const key = `${prefix}:${kind}`;
  const before = world.series.get(key) ?? {
    key,
    prefix: `${prefix}/${kind === "invoice" ? "I" : "C"}`,
    width: 5,
    next: 1,
  };
  const { series, number } = numbered(before);
  world.series.set(key, series);
  const named = new Set(said.map((line) => line.lineId));
  const corrects =
    kind === "invoice"
      ? []
      : world.documents
          .filter(
            (one) =>
              one.orderId === order.id &&
              one.kind === "invoice" &&
              one.lines.some((line) => named.has(line.lineId)),
          )
          .map((one) => one.number);
  world.documents.push({
    kind,
    number,
    orderId: order.id,
    issuedOn: day,
    corrects,
    lines: said,
    ...totalsOfDocument(said),
  });
}

const unitNetOf = (priced: PricedLine, includesTax: boolean) =>
  includesTax && priced.value > 0
    ? mulDiv(priced.unitPrice, priced.value - taxTotal(priced.taxes), priced.value)
    : priced.unitPrice;

const said = (order: Order, line: OrderLine, moved: Pool) =>
  documentLine(line, moved, order.includesTax);

/** Puts pieces on an invoice: those of a parcel that leaves, or whole lines. */
function invoice(world: World, order: Order, pieces: ReadonlyMap<string, number>) {
  const lines: DocumentLine[] = [];
  const after = {
    ...order,
    lines: order.lines.map((line) => {
      const units = pieces.get(line.id);
      if (units === undefined || (units === 0 && line.books.unbilled.value === 0)) return line;
      const { books, moved } = bill(line.books, units);
      lines.push(said(order, line, moved));
      return { ...line, books };
    }),
  };
  issue(world, after, "invoice", lines);
  return after;
}

/**
 * Saves an order. With `paid_or_sent`, an order that is paid in full gets its invoice here, so no
 * step that brings money or lowers the total can forget it.
 */
function save(world: World, order: Order) {
  world.orders.set(order.id, order);
  const paid = unbilledAndPaid(order, moneyOf(world, order.id));
  if (paid.length)
    world.orders.set(
      order.id,
      invoice(world, order, new Map(paid.map((line) => [line.id, line.books.unbilled.units]))),
    );
}

/** Looks at an order again after its money changed without any of its lines. */
function lookAgain(world: World, orderId: string) {
  const order = world.orders.get(orderId);
  if (order) save(world, order);
}

// ---------------------------------------------------------------- orders

export interface NewOrder {
  readonly includesTax: boolean;
  readonly invoiceWhen: Order["invoiceWhen"];
  readonly sendsUnpaid: boolean;
  readonly cod: boolean;
  readonly cashUnit?: number;
  readonly location: string;
  readonly series: string;
  readonly day: string;
  readonly lines: readonly PricedLine[];
  /** A code with a limit, and a gift card that pays a part. Both are held while the buyer pays. */
  readonly code?: string;
  readonly card?: { readonly account: string; readonly amount: number };
}

const lineFrom = (
  priced: PricedLine,
  includesTax: boolean,
  exchangeFor: string | null = null,
): OrderLine => ({
  id: priced.id,
  kind: priced.kind,
  variantId: priced.variantId,
  productId: priced.productId,
  title: priced.title,
  quantity: priced.quantity,
  noTax: priced.noTax,
  giftCard: priced.giftCard,
  unitNet: unitNetOf(priced, includesTax),
  books: booksOf({ units: priced.quantity, value: priced.value, taxes: priced.taxes }),
  cancelled: 0,
  returned: 0,
  writtenOff: 0,
  replaced: 0,
  exchangeFor,
});

const wantedAt = (lines: readonly PricedLine[], location: string) => {
  const wanted = new Map<string, number>();
  for (const line of lines)
    if (line.variantId !== null && !line.giftCard)
      wanted.set(
        keyOf(line.variantId, location),
        (wanted.get(keyOf(line.variantId, location)) ?? 0) + line.quantity,
      );
  return wanted;
};

const isThere = (world: World, lines: readonly PricedLine[], location: string) =>
  [...wantedAt(lines, location)].every(([key, units]) => freeAt(world, key) >= units);

/**
 * A buyer goes on to pay. The draft holds its stock, its code and its gift card until `heldUntil`.
 * With `short`, it is taken although the stock isn't there yet.
 */
export function draft(world: World, spec: NewOrder, short = false): string | false {
  const wanted = wantedAt(spec.lines, spec.location);
  if (!short && !isThere(world, spec.lines, spec.location)) return false;
  const total = sum(
    spec.lines.map((line) => line.value + (spec.includesTax ? 0 : taxTotal(line.taxes))),
  );
  if (
    spec.code !== undefined &&
    (world.used.get(spec.code) ?? 0) + heldOf(world, "code", spec.code) >=
      (world.limits.get(spec.code) ?? Infinity)
  )
    return false;
  if (
    spec.card &&
    (spec.card.amount <= 0 ||
      spec.card.amount >
        Math.min(
          total,
          balanceOf(world, spec.card.account) - heldOf(world, "card", spec.card.account),
        ))
  )
    return false;
  const id = newId(world, "order");
  world.facts.set(id, {
    location: spec.location,
    series: spec.series,
    cod: spec.cod,
    cashUnit: spec.cashUnit ?? 1,
    day: spec.day,
    code: spec.code ?? null,
  });
  world.orders.set(id, {
    id,
    number: null,
    status: "draft",
    heldUntil: world.now + HOLD,
    includesTax: spec.includesTax,
    invoiceWhen: spec.invoiceWhen,
    sendsUnpaid: spec.sendsUnpaid,
    lines: spec.lines.map((line) => lineFrom(line, spec.includesTax)),
    parcels: [],
    returns: [],
  });
  for (const [key, units] of wanted)
    world.holds.push({ orderId: id, kind: "stock", key, amount: units });
  if (spec.code !== undefined)
    world.holds.push({ orderId: id, kind: "code", key: spec.code, amount: 1 });
  if (spec.card)
    world.holds.push({
      orderId: id,
      kind: "card",
      key: spec.card.account,
      amount: spec.card.amount,
    });
  if (short) mayBeShort(world, [...wanted.keys()]);
  return id;
}

/**
 * A draft becomes an order: when its money arrives or is on its way, or at once with a manual way
 * to pay. Late money places it too. It may then exceed the limit of its code, and its stock may be
 * gone. It never takes more from a gift card than the card has.
 */
function makePlaced(world: World, id: string) {
  const order = orderOf(world, id);
  const late = order.heldUntil !== null && world.now >= order.heldUntil;
  const mine = world.holds.filter((hold) => hold.orderId === id);
  if (late) mayBeShort(world, keysOf(world, order));
  for (const hold of mine) {
    if (hold.kind === "code") world.used.set(hold.key, (world.used.get(hold.key) ?? 0) + 1);
    if (hold.kind === "code" && late)
      world.usedLate.set(hold.key, (world.usedLate.get(hold.key) ?? 0) + 1);
    if (hold.kind === "card") {
      const there = balanceOf(world, hold.key) - heldOf(world, "card", hold.key, id);
      const amount = Math.min(hold.amount, Math.max(0, there));
      if (amount > 0)
        world.credit.push({ account: hold.key, amount: -amount, orderId: id, reason: "redeemed" });
    }
  }
  world.holds.splice(0, world.holds.length, ...world.holds.filter((hold) => hold.orderId !== id));
  save(world, { ...order, status: "placed", heldUntil: null, number: String(++world.lastNumber) });
}

/** Places an order without a wait: staff place it, or the buyer chose a manual way to pay. */
export function place(world: World, spec: NewOrder, short = false): string | false {
  const id = draft(world, spec, short);
  if (id !== false) makePlaced(world, id);
  return id;
}

/** The clock deletes a draft that nobody pays for any more. A payment that may still arrive keeps it. */
export function expire(world: World, orderId: string) {
  const order = world.orders.get(orderId);
  if (
    order?.status !== "draft" ||
    order.heldUntil === null ||
    world.now < order.heldUntil ||
    askedOf(world, orderId) > 0
  )
    return false;
  world.orders.delete(orderId);
  world.facts.delete(orderId);
  world.holds.splice(
    0,
    world.holds.length,
    ...world.holds.filter((hold) => hold.orderId !== orderId),
  );
  return true;
}

/** A label says what to collect. So whatever changes what an order costs takes its packed parcels apart. */
function unpack(world: World, order: Order): Order {
  const labelled = order.parcels.filter(
    (parcel) => parcel.state === "packed" && parcel.collect > 0,
  );
  for (const parcel of labelled) closeCash(world, parcel.id);
  return {
    ...order,
    parcels: order.parcels.map((parcel) =>
      labelled.includes(parcel) ? { ...parcel, state: "cancelled" } : parcel,
    ),
  };
}

/** Staff add something to an order that exists. `exchangeFor` names the return that it is the other size of. */
export function addLine(
  world: World,
  orderId: string,
  priced: PricedLine,
  short = false,
  exchangeFor: string | null = null,
) {
  const order = orderOf(world, orderId);
  if (order.status !== "placed" || lineOf(order, priced.id)) return false;
  if (
    exchangeFor !== null &&
    !order.returns.some((one) => one.id === exchangeFor && one.wants === "exchange")
  )
    return false;
  if (!short && !isThere(world, [priced], factsOf(world, orderId).location)) return false;
  const after = unpack(world, {
    ...order,
    lines: [...order.lines, lineFrom(priced, order.includesTax, exchangeFor)],
  });
  save(world, after);
  if (short) mayBeShort(world, keysOf(world, after, [priced.id]));
  return true;
}

/**
 * The other size of an exchange costs what the pieces that it replaces cost, with their tax, so a
 * buyer who changes a size keeps their discount.
 */
export function sameAgain(
  world: World,
  orderId: string,
  lineId: string,
  units: number,
  variantId: string,
): PricedLine | false {
  const order = orderOf(world, orderId);
  const line = lineOf(order, lineId);
  if (!line || units <= 0 || units > line.books.billed.units) return false;
  const { value, taxes } = piecesOf(line.books.billed, units);
  return {
    id: `${lineId}-as-${variantId}`,
    kind: "item",
    variantId,
    productId: line.productId,
    title: line.title,
    quantity: units,
    unitPrice: mulDiv(value, 1, units),
    amount: value,
    discounts: [],
    value,
    taxClass: null,
    giftCard: false,
    taxes,
    noTax: line.noTax,
  };
}

/** Takes pieces off that weren't packed yet. An order with nothing left is cancelled, with its delivery and fees. */
export function cancelUnits(world: World, orderId: string, lineId: string, units: number) {
  const order = orderOf(world, orderId);
  const line = lineOf(order, lineId);
  // Only what is still to come can be cancelled, and no more than the buyer has bought. A gift card
  // never travels, so cancelling it closes the card.
  const still = line?.giftCard
    ? kept(line.books)
    : line
      ? Math.min(toSend(order, line), kept(line.books))
      : 0;
  if (order.status !== "placed" || !line || line.kind !== "item" || units <= 0 || units > still)
    return false;
  const credited: DocumentLine[] = [];
  const take = (one: OrderLine, count: number): OrderLine => {
    const dropped = drop(one.books, count);
    credited.push(said(order, one, dropped.credited));
    return { ...one, books: dropped.books, cancelled: one.cancelled + count };
  };
  let after = unpack(
    world,
    withLine(order, lineId, (one) => take(one, units)),
  );
  const items = after.lines.filter((one) => one.kind === "item");
  if (items.every((one) => kept(one.books) + one.returned + one.writtenOff === 0))
    after = {
      ...after,
      status: "cancelled",
      lines: after.lines.map((one) => (one.kind === "item" ? one : take(one, kept(one.books)))),
    };
  issue(world, after, "credit_note", credited);
  save(world, after);
  return true;
}

/** Money goes back while the buyer keeps the thing: a late parcel, or a delivery that is given back. */
export function allowance(world: World, orderId: string, lineId: string, amount: number) {
  const order = orderOf(world, orderId);
  const line = lineOf(order, lineId);
  if (
    order.status !== "placed" ||
    !line ||
    amount <= 0 ||
    amount > line.books.unbilled.value + line.books.billed.value
  )
    return false;
  const allowed = allow(line.books, amount);
  const after = unpack(
    world,
    withLine(order, lineId, (one) => ({ ...one, books: allowed.books })),
  );
  issue(world, after, "credit_note", [said(order, line, allowed.credited)]);
  save(world, after);
  return true;
}

// ---------------------------------------------------------------- money

/** Asks the buyer for what is due and not asked for yet. A draft's gift card is taken off first. */
export function ask(world: World, orderId: string, way: "online" | "bank"): string | false {
  const order = orderOf(world, orderId);
  const card =
    order.status === "draft"
      ? sum(
          world.holds
            .filter((hold) => hold.orderId === orderId && hold.kind === "card")
            .map((hold) => hold.amount),
        )
      : 0;
  const amount = dueNow(world, orderId) - askedOf(world, orderId) - card;
  if (order.status === "cancelled" || amount <= 0) return false;
  const id = newId(world, "payment");
  world.payments.push({
    id,
    orderId,
    way,
    parcelId: null,
    asked: amount,
    paid: 0,
    state: "unpaid",
    refunds: [],
  });
  return id;
}

/** The money arrived, or it never will. Money can arrive for a draft whose time is over, and for a cancelled order. */
export function settle(world: World, paymentId: string, arrived: boolean) {
  const payment = world.payments.find((one) => one.id === paymentId);
  if (payment?.state !== "unpaid" || payment.way === "cod") return false;
  payment.state = arrived ? "paid" : "closed";
  payment.paid = arrived ? payment.asked : 0;
  const order = orderOf(world, payment.orderId);
  if (arrived && order.status === "draft") makePlaced(world, order.id);
  else if (arrived) save(world, unpack(world, order));
  return true;
}

/** Whether a payment that was recorded can be taken away again: not if its money went back to the buyer since. */
function canTakeAway(world: World, payment: Payment) {
  const money = moneyOf(world, payment.orderId);
  const outside = sum(
    world.payments
      .filter((one) => one.orderId === payment.orderId)
      .flatMap((one) =>
        one.refunds.filter((refund) => refund.by === "outside").map((refund) => refund.amount),
      ),
  );
  return (
    payment.refunds.length === 0 &&
    money.paid - payment.paid - money.back + money.creditUsed - money.creditGiven + outside >= 0
  );
}

/** Staff recorded a transfer or cash by mistake. The row stays, and counts for nothing. */
export function voidPayment(world: World, paymentId: string) {
  const payment = world.payments.find((one) => one.id === paymentId);
  if (payment?.state !== "paid" || payment.way !== "bank" || !canTakeAway(world, payment))
    return false;
  payment.state = "void";
  payment.paid = 0;
  return true;
}

export function redeem(world: World, orderId: string, account: string, amount: number) {
  const order = orderOf(world, orderId);
  if (
    order.status !== "placed" ||
    amount <= 0 ||
    amount >
      Math.min(
        balanceOf(world, account) - heldOf(world, "card", account),
        dueNow(world, orderId) - askedOf(world, orderId),
      )
  )
    return false;
  world.credit.push({ account, amount: -amount, orderId, reason: "redeemed" });
  save(world, unpack(world, order));
  return true;
}

export const issueCredit = (world: World, account: string, amount: number) =>
  void world.credit.push({ account, amount, orderId: null, reason: "issued" });

/**
 * Gives back what the business owes, and never more. It goes back the way it came: online payments
 * first, the newest first, then cash and transfers by hand, and what a gift card paid as credit.
 */
export function refund(world: World, orderId: string, amount: number, account: string) {
  if (amount <= 0 || amount > -dueNow(world, orderId)) return false;
  let left = amount;
  const payments = world.payments
    .filter((one) => one.orderId === orderId && one.state === "paid")
    .toSorted(
      (a, b) =>
        Number(b.way === "online") - Number(a.way === "online") ||
        world.payments.indexOf(b) - world.payments.indexOf(a),
    );
  for (const payment of payments) {
    const part = Math.min(left, refundable(payment));
    if (part === 0) continue;
    payment.refunds.push({
      id: newId(world, "refund"),
      amount: part,
      state: payment.way === "online" ? "pending" : "done",
      by: "us",
    });
    left -= part;
  }
  if (left > 0) world.credit.push({ account, amount: left, orderId, reason: "refund" });
  return true;
}

/** Store credit instead of money, if the buyer chose that. */
export function refundAsCredit(world: World, orderId: string, amount: number, account: string) {
  if (amount <= 0 || amount > -dueNow(world, orderId)) return false;
  world.credit.push({ account, amount, orderId, reason: "refund" });
  return true;
}

export function settleRefund(world: World, refundId: string, arrived: boolean) {
  const payment = world.payments.find((one) =>
    one.refunds.some((refund) => refund.id === refundId),
  );
  const found = payment?.refunds.find((one) => one.id === refundId);
  if (!payment || found?.state !== "pending") return false;
  found.state = arrived ? "done" : "failed";
  lookAgain(world, payment.orderId);
  return true;
}

/** A bank or somebody in the provider's dashboard took money. Pakshi writes it down and does nothing else. */
export function takenOutside(world: World, paymentId: string, amount: number) {
  const payment = world.payments.find((one) => one.id === paymentId);
  if (!payment || amount <= 0 || amount > refundable(payment)) return false;
  payment.refunds.push({ id: newId(world, "refund"), amount, state: "done", by: "outside" });
  return true;
}

// ---------------------------------------------------------------- parcels

const parcelOf = (world: World, parcelId: string) => {
  for (const order of world.orders.values()) {
    const parcel = order.parcels.find((one) => one.id === parcelId);
    if (parcel) return { order, parcel };
  }
  return null;
};

const cashOf = (world: World, parcelId: string) =>
  world.payments.find((one) => one.parcelId === parcelId);

function closeCash(world: World, parcelId: string) {
  const cash = cashOf(world, parcelId);
  if (cash?.state === "unpaid") cash.state = "closed";
}

/** What the things in a parcel cost the buyer, with the delivery and fees if no parcel before it carried them. */
const worthOf = (order: Order, picks: Parcel["lines"]) => {
  const first = order.parcels.every(
    (one) => !["packed", "sent", "delivered", "refused"].includes(one.state),
  );
  return sum(
    order.lines.map((line) => {
      if (line.kind !== "item") return first ? owed(line.books, order.includesTax) : 0;
      const units = picks.find((one) => one.lineId === line.id)?.units ?? 0;
      const all: Pool = {
        units: kept(line.books),
        value: line.books.unbilled.value + line.books.billed.value,
        taxes: [...line.books.unbilled.taxes, ...line.books.billed.taxes],
      };
      return owedFor(piecesOf(all, Math.min(units, all.units)), order.includesTax);
    }),
  );
};

/**
 * Puts pieces into a parcel. They have to be on the shelf, and paid for unless the order may leave
 * unpaid. With cash on delivery, what the courier collects is fixed now, in whole units of cash. The
 * parcel that takes the last pieces collects all that is still due.
 */
export function pack(world: World, orderId: string, picks: Parcel["lines"]): string | false {
  const order = orderOf(world, orderId);
  const { location, cod, cashUnit } = factsOf(world, orderId);
  if (order.status !== "placed" || !picks.length) return false;
  if (!order.sendsUnpaid && dueNow(world, orderId) > 0) return false;
  for (const { lineId, units } of picks) {
    const line = lineOf(order, lineId);
    if (!line || line.variantId === null || units <= 0 || units > toSend(order, line)) return false;
    const key = keyOf(line.variantId, location);
    const wanted = sum(
      picks
        .filter((one) => lineOf(order, one.lineId)?.variantId === line.variantId)
        .map((one) => one.units),
    );
    if ((world.onHand.get(key) ?? 0) - packedAt(world, key) < wanted) return false;
  }
  if (new Set(picks.map((pick) => pick.lineId)).size !== picks.length) return false;
  const id = newId(world, "parcel");
  const rest = Math.max(0, dueNow(world, orderId) - askedOf(world, orderId));
  const isLast = order.lines.every(
    (line) => toSend(order, line) === (picks.find((pick) => pick.lineId === line.id)?.units ?? 0),
  );
  const part = Math.min(rest, worthOf(order, picks));
  const collect = !cod ? 0 : isLast ? rest : part - (part % cashUnit);
  if (collect > 0)
    world.payments.push({
      id: newId(world, "payment"),
      orderId,
      way: "cod",
      parcelId: id,
      asked: collect,
      paid: 0,
      state: "unpaid",
      refunds: [],
    });
  save(world, {
    ...order,
    parcels: [...order.parcels, { id, state: "packed", lines: picks, collect, restocked: false }],
  });
  return id;
}

/** Whether the returns of an order could do without the pieces that a parcel delivered. */
const returnsNeed = (order: Order, parcel: Parcel) =>
  parcel.lines.some(({ lineId, units }) => {
    const line = lineOf(order, lineId);
    if (!line) return true;
    const settled = cameBack(order, lineId) + line.writtenOff;
    return (
      unitsIn(order, lineId, ["delivered"]) - units < settled ||
      unitsIn(order, lineId, ["sent", "delivered"]) - units < settled + waitingBack(order, lineId)
    );
  });

/** A parcel moves: staff say so, or a courier reports it. A report can correct an earlier one. */
export function step(world: World, parcelId: string, to: ParcelState, restock = true) {
  const found = parcelOf(world, parcelId);
  if (!found || !afterParcel[found.parcel.state].includes(to)) return false;
  const { parcel } = found;
  let { order } = found;
  const cash = cashOf(world, parcelId);
  if (
    parcel.state === "delivered" &&
    (returnsNeed(order, parcel) || (cash && !canTakeAway(world, cash)))
  )
    return false;
  const keys = keysOf(
    world,
    order,
    parcel.lines.map((line) => line.lineId),
  );
  const stock = (by: number, reason: string) => {
    for (const { lineId, units } of parcel.lines) {
      const variantId = lineOf(order, lineId)?.variantId;
      if (variantId)
        move(world, keyOf(variantId, factsOf(world, order.id).location), by * units, reason);
    }
  };
  if (parcel.state === "packed" && to !== "cancelled") {
    const pieces = new Map(
      parcel.lines.map((line) => {
        const of = lineOf(order, line.lineId);
        return [line.lineId, of ? toBill(order, of, line.units) : 0] as const;
      }),
    );
    // The delivery and the fees travel on the first invoice.
    for (const line of order.lines)
      if (line.kind !== "item") pieces.set(line.id, line.books.unbilled.units);
    stock(-1, "sent");
    order = invoice(world, order, pieces);
  }
  if (cash && to === "delivered") Object.assign(cash, { state: "paid", paid: cash.asked });
  if (cash && to === "refused" && cash.state === "paid")
    Object.assign(cash, { state: "unpaid", paid: 0 });
  if (to === "back" || to === "lost" || to === "cancelled") closeCash(world, parcelId);
  if (to === "back" && restock) stock(1, "came back");
  if (to === "lost" || (to === "back" && !restock)) mayBeShort(world, keys);
  save(
    world,
    withoutStale({
      ...order,
      parcels: order.parcels.map((one) =>
        one.id === parcelId ? { ...one, state: to, restocked: to === "back" && restock } : one,
      ),
    }),
  );
  return true;
}

// ---------------------------------------------------------------- returns

const waitingBack = (order: Order, lineId: string) =>
  sum(
    order.returns
      .filter(isOpen)
      .flatMap((one) =>
        one.lines.filter((line) => line.lineId === lineId).map((line) => line.units),
      ),
  );

/** The pieces of a line that the buyer has or will get, and that no return names or settled. */
const withBuyer = (order: Order, line: OrderLine) =>
  unitsIn(order, line.id, ["sent", "delivered"]) -
  cameBack(order, line.id) -
  line.writtenOff -
  waitingBack(order, line.id);

/**
 * A parcel didn't arrive after all, so a request to give its things back is over. The newest ones
 * go first. One that was promised a new thing is closed with nothing counted.
 */
function withoutStale(order: Order): Order {
  const stale = order.returns.findLast(
    (one) =>
      isOpen(one) &&
      one.lines.some((said) => {
        const line = lineOf(order, said.lineId);
        return line !== undefined && withBuyer(order, line) < 0;
      }),
  );
  if (!stale) return order;
  const closed = stale.state === "approved" && stale.wants === "resend" ? "received" : "cancelled";
  return withoutStale(withReturn(order, stale.id, (one) => ({ ...one, state: closed })));
}

/** A buyer asks to give something back, or says that it arrived wrong. They can ask as soon as the parcel has left. */
export function requestReturn(
  world: World,
  orderId: string,
  request: Pick<Return, "wants" | "comesBack"> & { readonly picks: Parcel["lines"] },
): string | false {
  const order = orderOf(world, orderId);
  if (order.status !== "placed" || !request.picks.length) return false;
  for (const { lineId, units } of request.picks) {
    const line = lineOf(order, lineId);
    if (
      !line ||
      line.giftCard ||
      units <= 0 ||
      units > Math.min(withBuyer(order, line), line.books.billed.units)
    )
      return false;
  }
  const id = newId(world, "return");
  const lines = request.picks.map((pick) => ({ ...pick, received: 0, damaged: 0 }));
  save(world, {
    ...order,
    returns: [
      ...order.returns,
      { id, wants: request.wants, comesBack: request.comesBack, state: "requested", lines },
    ],
  });
  return id;
}

const returnOf = (world: World, returnId: string) => {
  for (const order of world.orders.values()) {
    const found = order.returns.find((one) => one.id === returnId);
    if (found) return { order, found };
  }
  return null;
};

const withReturn = (order: Order, returnId: string, change: (one: Return) => Return): Order => ({
  ...order,
  returns: order.returns.map((one) => (one.id === returnId ? change(one) : one)),
});

/** Credits pieces of a line. `stay` says whether they stay with the buyer or came back. */
function credited(
  order: Order,
  lineId: string,
  units: number,
  stay: boolean,
  notes: DocumentLine[],
): Order {
  const line = lineOf(order, lineId);
  if (!line) return order;
  const taken = credit(line.books, Math.min(units, line.books.billed.units));
  notes.push(said(order, line, taken.credited));
  const gone = taken.credited.units;
  return withLine(order, lineId, (one) => ({
    ...one,
    books: taken.books,
    returned: one.returned + (stay ? 0 : gone),
    writtenOff: one.writtenOff + (stay ? gone : 0),
  }));
}

/**
 * Staff answer a request. If nothing travels, the answer settles it: the buyer's pieces are credited
 * and stay with them, or new ones go out for nothing. A thing that goes out again is promised at
 * once, also if the broken one is still to come back.
 */
export function decide(world: World, returnId: string, to: "approved" | "refused" | "cancelled") {
  const at = returnOf(world, returnId);
  if (!at || !afterReturn[at.found.state].includes(to)) return false;
  const { found } = at;
  if (found.state === "approved" && found.wants === "resend") return false;
  // Money for a thing that stays with the buyer needs the thing to be there.
  const stays = to === "approved" && !found.comesBack && found.wants !== "resend";
  if (
    stays &&
    found.lines.some(
      ({ lineId, units }) =>
        units >
        unitsIn(at.order, lineId, ["delivered"]) -
          cameBack(at.order, lineId) -
          (lineOf(at.order, lineId)?.writtenOff ?? 0),
    )
  )
    return false;
  let order = withReturn(at.order, returnId, (one) => ({ ...one, state: to }));
  const notes: DocumentLine[] = [];
  if (to === "approved")
    for (const { lineId, units } of found.lines) {
      if (found.wants === "resend")
        order = withLine(order, lineId, (one) => ({ ...one, replaced: one.replaced + units }));
      else if (!found.comesBack) order = credited(order, lineId, units, true, notes);
    }
  if (to === "approved" && found.wants === "resend")
    mayBeShort(
      world,
      keysOf(
        world,
        order,
        found.lines.map((line) => line.lineId),
      ),
    );
  if (notes.length) order = unpack(world, order);
  issue(world, order, "credit_note", notes);
  save(world, order);
  return true;
}

/**
 * The things came back, and staff count them. What the buyer gets money for is credited now. What
 * isn't damaged goes back on the shelf. Never more comes back than was delivered.
 */
export function receive(
  world: World,
  returnId: string,
  counts: readonly {
    readonly lineId: string;
    readonly received: number;
    readonly damaged: number;
  }[],
) {
  const at = returnOf(world, returnId);
  if (!at || at.found.state !== "approved" || !at.found.comesBack) return false;
  for (const { lineId, received, damaged } of counts) {
    const asked = at.found.lines.find((line) => line.lineId === lineId);
    const line = lineOf(at.order, lineId);
    if (
      !asked ||
      !line ||
      received < 0 ||
      received > asked.units ||
      damaged < 0 ||
      damaged > received
    )
      return false;
    if (
      received >
      unitsIn(at.order, lineId, ["delivered"]) - cameBack(at.order, lineId) - line.writtenOff
    )
      return false;
  }
  let { order } = at;
  const notes: DocumentLine[] = [];
  for (const { lineId, received, damaged } of counts) {
    if (at.found.wants !== "resend") order = credited(order, lineId, received, false, notes);
    const variantId = lineOf(order, lineId)?.variantId;
    if (variantId)
      move(
        world,
        keyOf(variantId, factsOf(world, order.id).location),
        received - damaged,
        "returned",
      );
  }
  order = withReturn(order, returnId, (one) => ({
    ...one,
    state: "received",
    lines: one.lines.map((line) => ({
      ...line,
      ...counts.find((count) => count.lineId === line.lineId),
    })),
  }));
  if (notes.length) order = unpack(world, order);
  issue(world, order, "credit_note", notes);
  save(world, order);
  return true;
}
