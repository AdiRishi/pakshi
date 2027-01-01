import { minute } from "@repo/definition/time";
import type { InputOf } from "@repo/module/contract";
import { Database, rightsBehind, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import type { ShopInput } from "../contract/index.ts";
import type { orders } from "../contract/orders.ts";
import { orderOfLink } from "../order-page/open.ts";
import { applyEdit } from "../orders/apply-edit.ts";
import {
  editChanged,
  inputsForEdit,
  quoteEdit,
  Snapshot,
  type Edit,
} from "../orders/edit-quote.ts";
import { prepareRevisionFunding } from "../orders/funding.ts";
import { forBuyer, proposals, writeEditTerms } from "../orders/proposals.ts";
import { orderById, type OrderRow } from "../orders/rows.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { shopOfSite } from "../site.ts";
import { unexpired } from "../tax/at-checkout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { canDraft, placedOrder } from "./refuse.ts";

export const reviewEdit = Effect.fn("orders.reviewEdit")(function* (edit: Edit) {
  yield* canDraft;
  const { terms, snapshot } = yield* quoteEdit(edit);
  return { ...terms, reviewed: snapshot.reviewed };
});

type Decision = "accepted" | "declined" | "withdrawn";
const decide = Effect.fnUntraced(function* (
  order: OrderRow,
  proposal: string,
  decision: Decision,
  buyer: boolean,
) {
  const { sql } = yield* Database;
  const at = yield* Clock.currentTimeMillis;
  const by = buyer ? null : ((yield* rightsBehind)?.name ?? null);
  const [saved] =
    yield* sql`UPDATE shop_order_edits SET status=${decision},decided_at=${at},decided_by=${by},buyer=${Number(buyer)}
    WHERE id=${proposal} AND order_id=${order.id} AND status='pending' AND until>${at}
      AND revision=${order.revision} RETURNING id`;
  if (!saved) return yield* editChanged;
  if (decision === "accepted") yield* applyEdit(order, proposal, at);
  return (yield* proposals(order.id, at, true))[0]!;
});

type Submit = InputOf<typeof orders, "submit_edit">;
const writeSnapshot = Schema.encodeSync(Snapshot);
const save = Effect.fnUntraced(function* (
  input: Submit,
  quote: Effect.Success<ReturnType<typeof quoteEdit>>,
) {
  const { id, revision, action, reviewed } = input;
  const { sql } = yield* Database;
  const { inputs, terms, snapshot } = quote;
  const current = yield* inputsForEdit(input);
  if (!Equal.equals(inputs, current)) return yield* editChanged;
  const at = yield* Clock.currentTimeMillis;
  const { calculator } = snapshot;
  if (!unexpired(calculator, at)) return yield* editChanged;
  const until = Math.min(
    at + (action.kind === "send" ? action.minutes : 0) * minute,
    calculator.kind === "provider" && calculator.expiresAt !== null
      ? calculator.expiresAt
      : Infinity,
  );
  yield* sql`UPDATE shop_order_edits SET status='expired',decided_at=until WHERE order_id=${id} AND status='pending' AND until<=${at}`;
  const [pending] =
    yield* sql`SELECT id FROM shop_order_edits WHERE order_id=${id} AND status='pending'`;
  if (pending) return yield* staffRefusal("condition", forStaff.said("edit.pending"));
  const proposal = crypto.randomUUID();
  const by = (yield* rightsBehind)?.name ?? null;
  yield* sql`INSERT INTO shop_order_edits ${sql.insert({
    id: proposal,
    order_id: id,
    revision,
    at,
    until,
    by,
    reviewed,
    terms: writeEditTerms(terms),
    snapshot: writeSnapshot(snapshot),
    status: action.kind === "confirm" ? "accepted" : "pending",
    decided_at: action.kind === "confirm" ? at : null,
    decided_by: action.kind === "confirm" ? by : null,
  })}`;
  if (action.kind === "confirm") {
    yield* applyEdit(yield* placedOrder(id), proposal, at);
  } else if (inputs.holds.length) {
    yield* sql`INSERT INTO shop_stock_actions(once,request) VALUES (${proposal},${JSON.stringify(["edit", id])})`;
    yield* sql`INSERT INTO shop_reservations(id,item,units,until,at,by)
      SELECT ${proposal},value->>0,-(value->>1),${until},${at},${by} FROM json_each(${JSON.stringify(inputs.holds)})`;
  }
  if (action.kind === "send" && inputs.notify)
    yield* yield* emailBuyer(id, { about: "proposal", parcel: null, proposal });
  return (yield* proposals(id, at, true))[0]!;
});

export const submitEdit = Effect.fn("orders.submitEdit")(function* (input: Submit) {
  yield* canDraft;
  const quote = yield* quoteEdit(input);
  if (input.reviewed !== quote.snapshot.reviewed) return yield* editChanged;
  if (input.action.kind === "confirm" && quote.terms.difference && quote.inputs.payBy === "online")
    yield* prepareRevisionFunding(input.id);
  return yield* transaction(save(input, quote));
});

const respond = Effect.fnUntraced(function* (
  lookup: ReturnType<typeof orderOfLink>,
  proposal: string,
  decision: Decision,
  buyer: boolean,
) {
  const order = yield* lookup;
  if (!order || !order.person_id) return yield* editChanged;
  const [pending] = yield* proposals(order.id, yield* Clock.currentTimeMillis, true);
  if (!pending || pending.proposal !== proposal || pending.status !== "pending")
    return yield* editChanged;
  if (decision === "accepted" && pending.difference && order.pay_by === "online")
    yield* prepareRevisionFunding(order.id);
  return yield* transaction(
    Effect.gen(function* () {
      const latest = yield* lookup;
      if (!latest || latest.id !== order.id || latest.revision !== order.revision)
        return yield* editChanged;
      return yield* decide(latest, proposal, decision, buyer);
    }),
  );
});

export const decideEdit = Effect.fn("orders.decideEdit")(function* ({
  id,
  proposal,
  action,
}: InputOf<typeof orders, "decide_edit">) {
  yield* canDraft;
  return yield* respond(
    orderById(id),
    proposal,
    action.kind === "confirm" ? "accepted" : "withdrawn",
    false,
  );
});

export const respondToEdit = Effect.fn("shop.orders.respond")(function* ({
  link,
  proposal,
  decision,
}: ShopInput<"shop.orders.respond">) {
  yield* shopOfSite;
  return forBuyer(
    yield* respond(
      orderOfLink(link),
      proposal,
      decision === "accept" ? "accepted" : "declined",
      true,
    ),
  );
});
