import type { Shop } from "./site.ts";

/*
 * What is always true of the orders, however they came to be so. Each query finds what breaks one of the
 * rules, and the names are those that a failing test prints.
 */
const money = `(SELECT goods AS order_id,
    sum(state = 'open') AS open, sum(state = 'processing') AS processing,
    sum(CASE WHEN state = 'paid' AND mistaken = 0 AND cancelled_at IS NULL
      THEN amount - refunded ELSE 0 END) AS there,
    sum(CASE WHEN state = 'paid' AND mistaken = 0 AND cancelled_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM shop_parcels p WHERE p.cash_payment = payments.id AND p.late_cash AND p.decided IS NOT NULL)
      THEN amount - refunded ELSE 0 END) AS applied,
    sum(state = 'paid' AND mistaken = 0 AND cancelled_at IS NULL) AS paid
  FROM payments WHERE goods IS NOT NULL GROUP BY goods)`;

const rules = {
  "two labels wait for the same order": `SELECT order_id FROM shop_bookings
    WHERE parcel IS NULL AND state IN ('asked', 'booked', 'cancelling') GROUP BY order_id HAVING count(*) > 1`,
  "a label belongs to the wrong parcel": `SELECT b.id FROM shop_bookings b
    LEFT JOIN shop_parcels p ON p.order_id = b.order_id AND p.number = b.parcel
    WHERE b.parcel IS NOT NULL AND (p.id IS NULL OR p.state = 'packed' OR b.state <> 'booked'
      OR (p.once IS NOT b.id AND p.decided IS NOT 'again'))`,
  "a parcel left without its booked label": `SELECT p.id FROM shop_parcels p JOIN shop_bookings b
    ON b.order_id = p.order_id AND p.once = b.id WHERE b.parcel IS NOT p.number`,
  "a line has more pieces gone than it had": `SELECT id FROM shop_order_lines
    WHERE cancelled + sent + stranded > quantity OR returned > sent
      OR min(cancelled, sent, returned, stranded) < 0`,
  "a parcel that left is empty, or one that is here names pieces": `SELECT p.id FROM shop_parcels p
    WHERE (state = 'packed') = EXISTS (SELECT 1 FROM shop_parcel_lines x WHERE x.parcel_id = p.id)`,
  "a parcel has pieces of another order, or of none": `SELECT x.line_id FROM shop_parcel_lines x
    LEFT JOIN shop_parcels p ON p.id = x.parcel_id LEFT JOIN shop_order_lines l ON l.id = x.line_id
    WHERE p.order_id IS NOT l.order_id OR p.order_id IS NULL`,
  "two parcels of an order are packed, or have the same number": `SELECT order_id FROM shop_parcels
    GROUP BY order_id HAVING sum(state = 'packed') > 1 OR count(*) > count(DISTINCT number)`,
  "a line doesn't count what its parcels carry": `SELECT id FROM shop_order_lines l
    WHERE (sent, stranded) <> (SELECT coalesce(sum(units * (state NOT IN ('back', 'lost')) + assigned), 0),
        coalesce(sum(units * (state IN ('back', 'lost') AND decided IS NULL)), 0)
      FROM shop_parcel_lines x JOIN shop_parcels p ON p.id = x.parcel_id WHERE line_id = l.id)`,
  "only a paid original awaiting a replacement decision can partly fulfil an order": `SELECT p.id
    FROM shop_parcels p JOIN shop_parcel_lines x ON p.id=x.parcel_id WHERE x.assigned > 0
    AND (state <> 'lost' OR decided IS NOT 'again' OR cash_payment IS NULL OR late_delivery_at IS NULL)`,
  "a parcel that arrived has a decision or unfit pieces": `SELECT p.id FROM shop_parcels p
    WHERE state NOT IN ('back', 'lost') AND (decided IS NOT NULL OR EXISTS (
      SELECT 1 FROM shop_parcel_lines x WHERE x.parcel_id = p.id AND unfit > 0))`,
  "a cancelled order waits for a decision": `SELECT o.id FROM shop_orders o
    JOIN shop_order_lines l ON l.order_id = o.id WHERE status = 'cancelled' AND stranded > 0`,
  "a pool without pieces is worth something, or its tax is more than it is worth": `SELECT l.id
    FROM shop_order_lines l, json_each(json_array(
      json_array(quantity - cancelled - sent, unbilled_value, json(unbilled_taxes)),
      json_array(sent - returned, sent_value, json(sent_taxes)))) pool
    WHERE (pool.value ->> 0 = 0 AND (pool.value ->> 1 > 0
        OR EXISTS (SELECT 1 FROM json_each(pool.value -> 2) t WHERE t.value ->> 'amount' > 0)))
      OR pool.value ->> 1 < (SELECT coalesce(sum(t.value ->> 'amount'), 0)
        FROM json_each(pool.value -> 2) t)
      OR l.value <> amount - discount`,
  "a line is worth more or less than its parcels and what is here": `SELECT l.id
    FROM shop_order_lines l WHERE cancelled = 0 AND returned = 0
      AND EXISTS (SELECT 1 FROM shop_orders o WHERE o.id = l.order_id AND o.status = 'placed')
      AND (unbilled_value + sent_value <> value OR sent_value <> (
        SELECT coalesce(sum(iif(state IN ('back', 'lost'), round(x.value * 1.0 * x.assigned / x.units), x.value)), 0)
          FROM shop_parcel_lines x JOIN shop_parcels p ON p.id = x.parcel_id WHERE line_id = l.id))`,
  "a line has no tax and doesn't say why, or has one and says why not": `SELECT id
    FROM shop_order_lines WHERE (json_array_length(taxes) = 0) <> (no_tax IS NOT NULL)`,
  "the tax of a line isn't that of its rate": `SELECT l.id FROM shop_order_lines l, json_each(l.taxes) t
    WHERE t.value ->> 'base' <> l.value
      OR 2 * abs((t.value ->> 'amount') * (1000000 + (t.value ->> 'of'))
        - (t.value ->> 'base') * (t.value ->> 'ppm')) > 1000000 + (t.value ->> 'of')`,
  "an order that was cancelled here still costs something": `SELECT o.id FROM shop_orders o
    JOIN shop_order_lines l ON l.order_id = o.id WHERE o.status = 'cancelled'
      AND o.fulfilment_state IN ('unsent', 'packed') AND l.unbilled_value > 0`,
  "a draft has a number or a parcel": `SELECT id FROM shop_orders WHERE status = 'draft'
    AND (number IS NOT NULL OR placed_at IS NOT NULL
      OR EXISTS (SELECT 1 FROM shop_parcels p WHERE p.order_id = shop_orders.id))`,
  "an order has no number": `SELECT id FROM shop_orders WHERE status <> 'draft' AND number IS NULL`,
  "something else than a draft keeps things": `SELECT h.key FROM shop_holds h
    LEFT JOIN shop_orders o ON o.id = h.order_id WHERE o.status IS NOT 'draft'`,
  "an order says that it is further than its parcels are": `SELECT o.id FROM shop_orders o
    JOIN (SELECT o.id, sum(l.quantity - l.cancelled - l.sent - l.stranded) AS here,
        sum(l.sent) AS sent, sum(l.stranded) AS stranded
      FROM shop_orders o JOIN shop_order_lines l ON l.order_id = o.id AND l.kind = 'item'
      GROUP BY o.id) n ON n.id = o.id
    WHERE CASE fulfilment_state
      WHEN 'unsent' THEN sent + stranded > 0
      WHEN 'packed' THEN sent + stranded > 0
      WHEN 'part_sent' THEN sent + stranded = 0 OR here = 0 OR status <> 'placed'
      WHEN 'stranded' THEN stranded = 0 OR here > 0
      ELSE sent = 0 OR stranded > 0 OR here > 0 END`,
  "the copy of what is to be sent is wrong": `SELECT l.id FROM shop_order_lines l
    JOIN shop_orders o ON o.id = l.order_id WHERE l.to_send <> iif(l.kind = 'item'
      AND o.status = 'placed', l.quantity - l.cancelled - l.sent - l.stranded, 0)`,
  "the history of the stock doesn't lead to its number": `SELECT v.id FROM shop_items v
    WHERE v.stock IS NOT NULL AND v.stock <>
      (SELECT coalesce(sum(units), 0) FROM shop_stock_moves WHERE item = v.id)
    UNION SELECT item FROM (SELECT item, units, free,
      lag(free, 1, 0) OVER (PARTITION BY item ORDER BY id) AS before FROM shop_stock_moves)
      WHERE before + units <> free`,
  "a warning disagrees with what is free": `SELECT id FROM shop_variants v CROSS JOIN shop_stock_settings s
    WHERE (v.low_since IS NOT NULL) <> (v.on_sale = 1 AND v.counted = 1 AND v.stock IS NOT NULL
      AND v.stock < coalesce(v.low_at, s.low_at))`,
  "a discount belongs to another campaign": `SELECT o.id FROM shop_orders o
    LEFT JOIN shop_codes c ON c.id = o.promotion_id
    WHERE o.code IS NOT c.code OR o.currency <> c.currency`,
  "a draft has money": `SELECT o.id FROM shop_orders o JOIN ${money} m ON m.order_id = o.id
    WHERE o.status = 'draft' AND (m.there > 0 OR m.processing > 0)`,
  "a cancelled order has money, or can be paid": `SELECT o.id FROM shop_orders o
    JOIN ${money} m ON m.order_id = o.id
    WHERE o.status = 'cancelled' AND (m.open > 0 OR (m.there > 0 AND NOT EXISTS (
      SELECT 1 FROM shop_parcels p WHERE p.order_id = o.id AND cash_payment IS NOT NULL)))`,
  "an order that is paid counts as unpaid": `SELECT o.id FROM shop_orders o
    JOIN ${money} m ON m.order_id = o.id WHERE o.status = 'placed' AND o.paid_at IS NULL
      AND (o.pay_by <> 'cash' OR (NOT EXISTS (SELECT 1 FROM shop_order_lines l WHERE l.order_id=o.id
        AND l.unbilled_value > 0) AND NOT EXISTS (SELECT 1 FROM shop_parcels p
        WHERE p.order_id=o.id AND p.state IN ('sent','refused') AND p.collect > 0)))
      AND m.applied > 0 AND m.applied >= (SELECT iif(o.pay_by = 'cash',
        sum(unbilled_value + sent_value), sum(value)) FROM shop_order_lines l WHERE l.order_id = o.id)`,
  "an order is to be packed, and nobody has paid it": `SELECT o.id FROM shop_orders o
    LEFT JOIN ${money} m ON m.order_id = o.id WHERE o.status = 'placed'
      AND o.released_at IS NOT NULL AND o.pay_by = 'online'
      AND o.fulfilment_state IN ('unsent', 'packed', 'part_sent') AND coalesce(m.paid, 0) = 0`,
  "an order waits for nothing": `SELECT o.id FROM shop_orders o
    LEFT JOIN ${money} m ON m.order_id = o.id WHERE o.status = 'placed' AND o.paid_at IS NULL
      AND o.pay_by = 'online' AND coalesce(m.open + m.processing + m.paid, 0) = 0`,
  "a parcel doesn't say what to collect, or one that is paid does": `SELECT p.id FROM shop_parcels p
    JOIN shop_orders o ON o.id = p.order_id
    WHERE p.state <> 'packed' AND (p.collect IS NOT NULL) <> (o.pay_by = 'cash')`,
  "a parcel was delivered without its cash, or has some although it wasn't": `SELECT p.id
    FROM shop_parcels p WHERE iif(cash_payment IS NULL, state = 'delivered' AND collect > 0,
      state <> 'delivered' AND decided IS NULL)`,
  "the books have other cash than the couriers brought": `SELECT o.id FROM shop_orders o
    LEFT JOIN ${money} m ON m.order_id = o.id WHERE o.pay_by = 'cash' AND o.status = 'placed'
      AND coalesce(m.paid, 0) <> (SELECT count(cash_payment) FROM shop_parcels WHERE order_id = o.id)`,
  "the couriers bring other money than the order costs": `SELECT o.id FROM shop_orders o
    WHERE o.pay_by = 'cash' AND o.status = 'placed' AND o.fulfilment_state IN ('sent', 'delivered')
      AND NOT EXISTS (SELECT 1 FROM shop_order_lines l WHERE l.order_id = o.id AND cancelled > 0)
      AND (SELECT sum(value) FROM shop_order_lines l WHERE l.order_id = o.id) <>
        (SELECT coalesce(sum(collect),0) FROM shop_parcels p WHERE p.order_id = o.id
          AND state IN ('sent', 'refused', 'delivered')) +
        (SELECT coalesce(sum(round(x.value * 1.0 * x.assigned / x.units)),0)
          FROM shop_parcels p JOIN shop_parcel_lines x ON x.parcel_id=p.id WHERE p.order_id=o.id AND x.assigned > 0)`,
  "an order is late, and the clock has forgotten it": `SELECT o.id FROM shop_orders o
    WHERE o.status = 'placed' AND o.paid_at IS NULL AND o.pay_until <= $now
      AND o.fulfilment_state = 'unsent'`,
};

/** Paid and cancelled orders that the site never heard of. */
export async function unheard(shop: Shop) {
  const hears = (name: string, id: string) =>
    shop.events.some((one) => one.name === name && JSON.stringify(one.event).includes(id));
  const orders = await shop.rows(`SELECT id, status, paid_at FROM shop_orders o
    WHERE EXISTS (SELECT 1 FROM payments p WHERE p.goods = o.id AND p.state = 'paid')`);
  return orders.flatMap(({ id, status, paid_at: paidAt }) => [
    ...(paidAt === null || hears("order.paid", String(id)) ? [] : [`${id} was paid`]),
    ...(status !== "cancelled" || hears("order.cancelled", String(id)) ? [] : [`${id} ended`]),
  ]);
}

/**
 * How many pieces and uses of a code drafts keep beyond what there is. Staff who count less and late
 * money can bring that about, and what a buyer does never can.
 */
export async function keptTooMuch(shop: Shop) {
  const [kept] = await shop.rows(
    `SELECT coalesce(sum(max(0, held - max(0, free))), 0) AS amount FROM (
      SELECT sum(h.amount) AS held, coalesce(
        (SELECT stock + coalesce((SELECT sum(units) FROM shop_expected
          WHERE item = h.key AND sells = 1 AND received IS NULL), 0)
          FROM shop_items WHERE id = h.key AND h.kind = 'stock'),
        (SELECT most - (SELECT count(*) FROM shop_orders WHERE promotion_id = h.key AND status = 'placed')
          FROM shop_codes WHERE id = h.key AND h.kind = 'code')) AS free
      FROM shop_holds h JOIN shop_orders o ON o.id = h.order_id
      WHERE o.held_until > ? GROUP BY h.kind, h.key) WHERE free IS NOT NULL`,
    shop.now(),
  );
  return Number(kept?.["amount"]);
}

/** The rules that the tables break now, with what breaks them. */
export async function brokenRules(shop: Shop) {
  const broken: Record<string, readonly object[]> = {};
  for (const [rule, query] of Object.entries(rules)) {
    const found = await shop.rows(query.replaceAll("$now", String(shop.now())));
    if (found.length) broken[rule] = found;
  }
  return broken;
}

const tables = [
  "orders",
  "bookings",
  "order_lines",
  "holds",
  "parcels",
  "parcel_lines",
  "variants",
  "stock_moves",
  "stock_settings",
  "expected",
  "codes",
  "returns",
] as const;

/** Everything that the shop has in its tables about orders, as text for each table. */
export async function shopTables(shop: Shop) {
  const read = tables.map((name) => shop.rows(`SELECT * FROM shop_${name} ORDER BY 1, 2`));
  return (await Promise.all(read)).map((rows) => JSON.stringify(rows));
}

/** The tables that aren't as they were. A refusal has to change nothing. */
export async function changedIn(shop: Shop, before: readonly string[]) {
  const now = await shopTables(shop);
  return tables.filter((_, index) => now[index] !== before[index]);
}
