import { PlaceSchema } from "@repo/addresses/schema";
import { addressLines } from "@repo/addresses/world";
import { wireMoney } from "@repo/definition/wire";
import { Call, Database, type ReadThing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { forStaff } from "../texts/staff/index.ts";
import { idIn, timeOf } from "./thing.ts";

const Text = Schema.NullOr(Schema.String);
const Time = Schema.NullOr(Schema.Int);

const OrderRow = Schema.Struct({
  id: Schema.String,
  number: Schema.NullOr(Schema.Int),
  currency: Schema.String,
  draft: Schema.BooleanFromBit,
  total: Schema.Int,
  revision: Schema.Int,
  account_id: Text,
  name: Text,
  email: Text,
  phone: Text,
  address: Schema.NullOr(Schema.fromJsonString(PlaceSchema)),
  tracking: Text,
  ready_at: Time,
  sent_at: Time,
  cancelled_at: Time,
  parcels: Schema.Int,
  delivered: Schema.Int,
  not_delivered: Schema.Int,
  left_out: Schema.Int,
  returned: Schema.Int,
  given_back: Schema.Int,
});

/** An order for the activity log. */
export const orderThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { sql } = yield* Database;
  const [language] = (yield* Call).release.definition.languages;
  const id = idIn(input);
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: OrderRow,
    execute:
      () => sql`SELECT o.id, o.number, currency, o.revision, (o.staff_draft AND o.placed_at IS NULL) AS draft,
        (SELECT coalesce(sum(value),0) FROM shop_order_lines WHERE order_id=o.id) AS total, account_id, name, email, phone, o.address,
        group_concat(coalesce(p.tracking, p.tracking_url), ', ') AS tracking,
        max(p.packed_at) AS ready_at, max(p.sent_at) AS sent_at, cancelled_at,
        coalesce(sum(p.state <> 'packed'), 0) AS parcels,
        coalesce(sum(p.state = 'delivered'), 0) AS delivered,
        coalesce(sum(p.state IN ('refused', 'back', 'lost')), 0) AS not_delivered,
        (SELECT coalesce(sum(cancelled), 0) FROM shop_order_lines WHERE order_id = o.id
          AND kind = 'item') AS left_out,
        (SELECT coalesce(sum(returned), 0) FROM shop_order_lines WHERE order_id = o.id) AS returned,
        (SELECT coalesce(sum(u.amount), 0) FROM shop_refunds r
          JOIN shop_refund_parts p ON p.refund=r.id JOIN shop_funding_uses u ON u.request=p.request
          WHERE r.order_id = o.id) AS given_back
      FROM shop_orders o LEFT JOIN shop_parcels p ON p.order_id = o.id WHERE o.id = ${id}
      GROUP BY o.id`,
  });
  const [row] = yield* read();
  if (!row) return null;
  return {
    kind: "order",
    id,
    name: row.draft ? row.id : `#${row.number ?? ""}`,
    needs: row.draft ? "orders.edit" : "orders.read",
    accountId: row.account_id,
    fields: {
      ...(row.draft && {
        total: { label: forStaff.said("draft.total"), value: wireMoney(row.total, row.currency) },
        revision: { label: forStaff.said("draft.revision"), value: row.revision },
      }),
      ready: { label: forStaff.said("log.ready"), value: timeOf(row.ready_at) },
      sent: { label: forStaff.said("log.sent"), value: timeOf(row.sent_at) },
      parcels: { label: forStaff.said("log.parcels"), value: row.parcels },
      delivered: { label: forStaff.said("log.delivered"), value: row.delivered },
      notDelivered: { label: forStaff.said("log.notDelivered"), value: row.not_delivered },
      cancelled: { label: forStaff.said("log.cancelled"), value: timeOf(row.cancelled_at) },
      tracking: { label: forStaff.said("log.tracking"), value: row.tracking },
      name: { label: forStaff.said("log.name"), value: row.name },
      email: { label: forStaff.said("log.email"), value: row.email },
      phone: { label: forStaff.said("log.phone"), value: row.phone },
      address: {
        label: forStaff.said("log.address"),
        value: row.address && addressLines(row.address, language).join(", "),
      },
      leftOut: { label: forStaff.said("log.leftOut"), value: row.left_out },
      returned: {
        label: forStaff.said("log.returned"),
        value: row.returned,
      },
      givenBack: {
        label: forStaff.said("log.givenBack"),
        value: wireMoney(row.given_back, row.currency),
      },
    },
  };
});
