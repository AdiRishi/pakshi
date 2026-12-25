import assert from "node:assert/strict";

import { totalsOfDocument } from "@repo/invoices/rules";

import { kept, owedFor, taxIn, type Pool } from "../../src/rules/books.ts";
import { sum } from "../../src/rules/money.ts";
import {
  cameBack,
  dueOf,
  isOpen,
  netPaid,
  stateOf,
  toSend,
  totalOf,
  unbilledAndPaid,
  unitsIn,
} from "../../src/rules/order.ts";
import { askedOf, balanceOf, heldOf, moneyOf, packedAt, refundable, type World } from "./world.ts";

/*
 * The rules that always hold, with the numbers that MODEL.md gives them. `checkRules` runs after
 * every step of a random walk, and `checkStep` after the steps that it names. `issued` keeps each
 * document as it was when it was issued.
 */

const taxesOf = (pool: Pool) =>
  new Map(pool.taxes.map((tax) => [`${tax.name}@${tax.ppm}`, tax.amount]));

function checkPool(pool: Pool, where: string) {
  assert.ok(pool.units >= 0 && pool.value >= 0, `R2 ${where}: a pool is never below zero`);
  if (pool.units === 0) assert.equal(pool.value, 0, `R2 ${where}: no pieces, no value`);
  if (pool.value === 0) assert.equal(taxIn(pool), 0, `R2 ${where}: no value, no tax`);
  for (const tax of pool.taxes)
    assert.ok(
      tax.amount >= 0 && tax.base >= 0 && tax.amount <= tax.base,
      `R2 ${where}: tax is part of its base`,
    );
}

const left: readonly ("sent" | "delivered" | "refused" | "back" | "lost")[] = [
  "sent",
  "delivered",
  "refused",
  "back",
  "lost",
];

export function checkRules(world: World, issued: Map<string, string>) {
  const stillToLeave = new Map<string, number>();
  for (const order of world.orders.values()) {
    const money = moneyOf(world, order.id);
    const documents = world.documents.filter((one) => one.orderId === order.id);
    const location = world.facts.get(order.id)?.location;

    for (const line of order.lines) {
      const where = `${order.id}/${line.id}`;
      assert.equal(
        kept(line.books) + line.cancelled + line.returned + line.writtenOff,
        line.quantity,
        `R1 ${where}: every piece is kept, cancelled, returned or written off`,
      );
      checkPool(line.books.unbilled, where);
      checkPool(line.books.billed, where);

      // R3. What the invoices say less what the credit notes say is what is billed now.
      const about = (kind: "invoice" | "credit_note") =>
        documents
          .filter((one) => one.kind === kind)
          .flatMap((one) => one.lines.filter((said) => said.lineId === line.id));
      const balance = (pick: (said: ReturnType<typeof about>[number]) => number) =>
        sum(about("invoice").map(pick)) - sum(about("credit_note").map(pick));
      assert.equal(
        balance((said) => said.gross),
        owedFor(line.books.billed, order.includesTax),
        `R3 ${where}: documents add up to what is billed`,
      );
      assert.equal(
        balance((said) => said.quantity),
        line.books.billed.units,
        `R3 ${where}: pieces on documents`,
      );
      for (const [name, amount] of taxesOf(line.books.billed))
        assert.equal(
          balance((said) =>
            sum(
              said.taxes
                .filter((tax) => `${tax.name}@${tax.ppm}` === name)
                .map((tax) => tax.amount),
            ),
          ),
          amount,
          `R3 ${where}: ${name} on documents`,
        );

      assert.ok(toSend(order, line) >= 0, `R6 ${where}: never more in parcels than was bought`);
      const delivered = unitsIn(order, line.id, ["delivered"]);
      assert.ok(
        cameBack(order, line.id) + line.writtenOff <= delivered,
        `R18 ${where}: ${cameBack(order, line.id)} came back and ${line.writtenOff} stay of ${delivered} delivered`,
      );
      assert.ok(
        line.returned <= cameBack(order, line.id),
        `R18 ${where}: what is credited as returned came back`,
      );
      if (line.kind === "item") {
        const billedEver = sum(about("invoice").map((said) => said.quantity));
        if (order.invoiceWhen === "sent")
          assert.ok(
            billedEver <= unitsIn(order, line.id, left),
            `R20 ${where}: ${billedEver} billed, and fewer left`,
          );
      }
      const named = sum(
        order.returns
          .filter(isOpen)
          .flatMap((one) =>
            one.lines.filter((said) => said.lineId === line.id).map((said) => said.units),
          ),
      );
      assert.ok(
        named <=
          unitsIn(order, line.id, ["sent", "delivered"]) -
            cameBack(order, line.id) -
            line.writtenOff,
        `R26 ${where}: open returns name ${named} pieces, more than the buyer has`,
      );
      if (line.giftCard)
        assert.equal(
          sum(
            order.parcels.flatMap((parcel) =>
              parcel.lines.filter((one) => one.lineId === line.id).map((one) => one.units),
            ),
          ),
          0,
          `R22 ${where}: a gift card is never packed`,
        );
      if (order.status === "placed" && line.variantId !== null && !line.giftCard) {
        const key = `${line.variantId}@${location}`;
        const toLeave =
          kept(line.books) +
          line.writtenOff +
          line.returned +
          line.replaced -
          unitsIn(order, line.id, ["sent", "delivered", "refused"]);
        stillToLeave.set(key, (stillToLeave.get(key) ?? 0) + toLeave);
      }
    }

    if (order.status === "draft") {
      assert.ok(
        order.number === null && documents.length === 0 && order.parcels.length === 0,
        `R24 ${order.id}: a draft has no number, no document and no parcel`,
      );
      continue;
    }
    assert.deepEqual(
      unbilledAndPaid(order, money),
      [],
      `R4 ${order.id}: what is paid in full is on an invoice`,
    );
    if (order.status === "cancelled")
      assert.equal(totalOf(order), 0, `R7 ${order.id}: a cancelled order costs nothing`);
    // A bank can take money after the shop gave it back as credit. Only that brings an order below zero.
    const payments = world.payments.filter((one) => one.orderId === order.id);
    const takenOutside = sum(
      payments.flatMap((one) =>
        one.refunds.filter((refund) => refund.by === "outside").map((refund) => refund.amount),
      ),
    );
    assert.ok(
      netPaid(money) + takenOutside >= 0,
      `R8 ${order.id}: Pakshi never gives back more than arrived`,
    );
    const state = stateOf(order, money);
    if (state.done)
      assert.equal(
        dueOf(order, money),
        0,
        `R9 ${order.id}: nothing is due on an order that is done`,
      );
    if (state.fulfilment === "delivered")
      assert.equal(
        sum(order.lines.map((line) => toSend(order, line))),
        0,
        `R9 ${order.id}: delivered means nothing to send`,
      );

    // R23. Cash at the door is recorded once for each parcel, and only for a parcel that was delivered.
    for (const parcel of order.parcels) {
      const cash = payments.filter((one) => one.parcelId === parcel.id);
      assert.ok(cash.length <= 1, `R23 ${parcel.id}: one row of cash for a parcel`);
      for (const row of cash) {
        assert.equal(row.asked, parcel.collect, `R23 ${parcel.id}: the row is what the label says`);
        if (row.state === "paid")
          assert.equal(
            parcel.state,
            "delivered",
            `R23 ${parcel.id}: cash only from a parcel that was delivered`,
          );
      }
    }
  }

  for (const payment of world.payments) {
    assert.ok(
      refundable(payment) >= 0,
      `R8 ${payment.id}: no payment gives back more than it brought`,
    );
    assert.ok(
      payment.paid === 0 || payment.paid === payment.asked,
      `R8 ${payment.id}: a payment brings what was asked or nothing`,
    );
  }

  // R10. Numbers of a series are 1, 2, 3 without a gap, and no document changes.
  for (const series of world.series.values()) {
    const numbers = world.documents
      .map((one) => one.number)
      .filter((number) => number.startsWith(series.prefix));
    assert.deepEqual(
      numbers,
      Array.from(
        { length: series.next - 1 },
        (_, index) => `${series.prefix}${String(index + 1).padStart(series.width, "0")}`,
      ),
      `R10 ${series.key}: consecutive numbers`,
    );
  }
  for (const document of world.documents) {
    const now = JSON.stringify(document);
    const before = issued.get(document.number) ?? now;
    issued.set(document.number, before);
    assert.equal(now, before, `R10 ${document.number}: a document never changes`);
    for (const line of document.lines)
      assert.equal(
        line.gross,
        line.net + sum(line.taxes.map((tax) => tax.amount)),
        `R11 ${document.number}: net and tax make gross`,
      );
    assert.deepEqual(
      { net: document.net, tax: document.tax, gross: document.gross },
      totalsOfDocument(document.lines),
      `R11 ${document.number}: totals are the sums of the lines`,
    );
    if (document.kind === "credit_note") {
      const naming = world.documents.filter(
        (one) =>
          one.orderId === document.orderId &&
          one.kind === "invoice" &&
          one.lines.some((line) => document.lines.some((said) => said.lineId === line.lineId)),
      );
      assert.ok(
        document.corrects.length > 0,
        `R11 ${document.number}: a credit note names an invoice`,
      );
      assert.deepEqual(
        document.corrects,
        naming.map((one) => one.number).filter((number) => document.corrects.includes(number)),
        `R11 ${document.number}: and only invoices that have its lines`,
      );
    }
  }

  // R12. The shelf. R19: only what is fit for sale comes back to it. R21: nothing is promised twice.
  for (const [key, onHand] of world.onHand) {
    assert.equal(
      onHand,
      sum(world.moves.filter((move) => move.key === key).map((move) => move.by)),
      `R12 ${key}: the stock is the sum of its movements`,
    );
    assert.ok(onHand >= packedAt(world, key), `R12 ${key}: what is packed is on the shelf`);
    if (!world.short.has(key))
      assert.ok(
        onHand - (stillToLeave.get(key) ?? 0) - heldOf(world, "stock", key) >= 0,
        `R21 ${key}: ${onHand} on the shelf, ${stillToLeave.get(key)} promised to orders and ${heldOf(world, "stock", key)} held`,
      );
  }
  const moved = (reason: string) =>
    sum(world.moves.filter((move) => move.reason === reason).map((move) => move.by));
  const orders = [...world.orders.values()];
  assert.equal(
    moved("returned"),
    sum(
      orders.flatMap((order) =>
        order.returns
          .filter((one) => one.state === "received")
          .flatMap((one) => one.lines.map((line) => line.received - line.damaged)),
      ),
    ),
    "R19: a return puts on the shelf what isn't damaged",
  );
  const restocked = orders.flatMap((order) =>
    order.parcels
      .filter((parcel) => parcel.state === "back" && parcel.restocked)
      .flatMap((parcel) =>
        parcel.lines
          .filter((line) =>
            order.lines.some((one) => one.id === line.lineId && one.variantId !== null),
          )
          .map((line) => line.units),
      ),
  );
  assert.equal(
    moved("came back"),
    sum(restocked),
    "R19: a parcel that is back is put on the shelf only if staff say so",
  );

  // R13. Gift cards and store credit. R14: a code is used as often as staff allow, and late money alone goes over.
  for (const account of new Set(world.credit.map((entry) => entry.account)))
    assert.ok(
      balanceOf(world, account) >= 0,
      `R13 ${account}: a credit account is never below zero`,
    );
  for (const [code, limit] of world.limits)
    assert.ok(
      (world.used.get(code) ?? 0) + heldOf(world, "code", code) <=
        limit + (world.usedLate.get(code) ?? 0),
      `R14 ${code}: used more often than its limit`,
    );

  // R24. Numbers of orders go up by one as they are placed, and only a draft holds anything.
  const numbers = orders
    .flatMap((order) => (order.number === null ? [] : [Number(order.number)]))
    .toSorted((a, b) => a - b);
  assert.deepEqual(
    numbers,
    numbers.map((_, index) => 1001 + index),
    "R24: order numbers have no gap",
  );
  for (const hold of world.holds)
    assert.equal(
      world.orders.get(hold.orderId)?.status,
      "draft",
      `R24 ${hold.orderId}: only a draft holds`,
    );
}

/**
 * R25. What holds right after a step that asks for money: nobody is asked for more than is due and
 * not asked for yet. Not the buyer by a second link, and not the couriers together. `before` is how
 * many payments there were.
 */
export function checkStep(world: World, before: number) {
  for (const row of world.payments.slice(before)) {
    const order = world.orders.get(row.orderId);
    if (!order || row.state !== "unpaid") continue;
    const card = sum(
      world.holds
        .filter((hold) => hold.orderId === order.id && hold.kind === "card")
        .map((hold) => hold.amount),
    );
    const others = askedOf(world, order.id) - row.asked;
    const due = dueOf(order, moneyOf(world, order.id));
    assert.ok(
      row.asked + card <= Math.max(0, due - others),
      `R25 ${order.id}: ${row.asked} asked beside ${others}, and ${due} is due`,
    );
  }
}
