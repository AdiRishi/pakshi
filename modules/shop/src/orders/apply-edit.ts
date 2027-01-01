import { exact } from "@repo/definition/numbers/server";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { writeOptions } from "../catalogue/options.ts";
import { orderChanged } from "../staff/refuse.ts";
import { reviewStock, stockDelta, swapStock } from "../stock/revision.ts";
import { carryOut } from "./carry-out.ts";
import { ridesAlong } from "./cash.ts";
import { editContext, Snapshot } from "./edit-quote.ts";
import { reviseFunding } from "./funding.ts";
import { adjustInvoice, sold } from "./invoice.ts";
import { countParcels } from "./parcels.ts";
import { writeRevision } from "./revisions.ts";
import { costOf, type OrderRow, writeRateSource, writeTaxes, writeTaxTerms } from "./rows.ts";
import { emailBuyer } from "./tell-buyer.ts";

const snapshots = rowsOf(Schema.Struct({ snapshot: Snapshot, revision: Schema.Int }));

export const applyEdit = Effect.fnUntraced(function* (
  order: OrderRow,
  proposal: string,
  at: number,
) {
  const { sql } = yield* Database;
  const { id } = order;
  const [row] = yield* snapshots(
    sql`SELECT snapshot,revision FROM shop_order_edits WHERE order_id=${id} AND id=${proposal}`,
  );
  if (!row || row.revision !== order.revision || !order.tax_terms) return yield* orderChanged;
  const { snapshot } = row;
  const { lines, editable, paid, credit } = yield* editContext(order);
  if (paid !== snapshot.paid || credit !== snapshot.credit) return yield* orderChanged;
  const { number, changed, calculator } = snapshot;
  const before = lines.filter((line) => changed.includes(line.id));
  if (before.some((line) => !editable.includes(line) && !ridesAlong(line)))
    return yield* orderChanged;
  const after = snapshot.lines.filter((line) => changed.includes(line.id));
  const delta = stockDelta(lines, snapshot.lines);
  const { reserve } = yield* reviewStock(id, delta);
  if (!Equal.equals(reserve, snapshot.reserve)) return yield* orderChanged;
  yield* sql`INSERT INTO shop_order_revisions(order_id,number,change) VALUES (${id},${number},${writeRevision(snapshot)})`;
  // Old tender allocations still reference removed lines.
  for (const line of before)
    if (!after.some((item) => item.id === line.id))
      yield* sql`UPDATE shop_order_lines SET kind='removed',value=0,to_send=0,unbilled_value=0 WHERE id=${line.id}`;
  const printed = lines.some((line) => line.on_slip !== null);
  for (const line of after) {
    const fields = {
      ...line,
      options: writeOptions(line.options),
      tax_rate: line.tax_rate && writeRateSource(line.tax_rate),
      taxes: writeTaxes(line.taxes),
      sent_taxes: writeTaxes(line.taxes.map((tax) => ({ ...tax, amount: 0, base: 0 }))),
      unbilled_value: line.value,
      unbilled_taxes: writeTaxes(line.taxes),
      to_send: line.kind === "item" ? line.quantity : 0,
      on_slip: printed && line.kind === "item" ? -1 : null,
    };
    if (before.some((item) => item.id === line.id))
      yield* sql`UPDATE shop_order_lines SET ${sql.update(fields)} WHERE id=${line.id}`;
    else
      yield* sql`INSERT INTO shop_order_lines ${sql.insert({ ...fields, order_id: id, note: "" })}`;
  }
  yield* swapStock(id, delta);
  const terms = { ...order.tax_terms, calculator };
  yield* sql`UPDATE shop_orders SET updated_at=${at},tax_terms=${writeTaxTerms(terms)} WHERE id=${id}`;
  yield* carryOut(countParcels(sql, id));
  yield* adjustInvoice({ ...order, tax_terms: terms }, { number, at }, changed, after.map(sold));
  yield* reviseFunding(id, exact(costOf(snapshot.lines).total).minus(costOf(lines).total).units);
  if (order.email) yield* yield* emailBuyer(id, { about: "revised", parcel: null });
});
