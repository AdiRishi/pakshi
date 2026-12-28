import type { InputOf } from "@repo/module/contract";
import { staffRefusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { orders } from "../contract/orders.ts";
import { carryOut } from "../orders/carry-out.ts";
import { openFunding } from "../orders/funding.ts";
import { describe } from "../orders/paying.ts";
import { orderById } from "../orders/rows.ts";
import { placeOrder } from "../orders/steps.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { forStaff } from "../texts/staff/index.ts";
import { confirmDraft, getDraft, review } from "./drafts.ts";
import { canDraft } from "./refuse.ts";

export const submitDraft = Effect.fn("orders.submitDraft")(function* (
  input: InputOf<typeof orders, "submit_draft">,
) {
  yield* canDraft;
  const { id, confirmation } = input;
  if ((yield* orderById(id))?.draft_confirmation === confirmation) return yield* getDraft({ id });
  const checked = yield* review(input);
  if (checked.comparison.confirmation !== confirmation)
    return yield* staffRefusal("condition", forStaff.said("order.changed"));
  return yield* transaction(
    Effect.gen(function* () {
      if ((yield* orderById(id))?.draft_confirmation === confirmation)
        return yield* getDraft({ id });
      yield* confirmDraft(input, checked);
      const found = yield* describe(id);
      if (!found) return yield* staffRefusal("not_found", forStaff.said("order.none"));
      if (found.order.pay_by === "cash") {
        yield* placeOrder(found);
        yield* carryOut([yield* emailBuyer(id, { about: "placed", parcel: null })]);
      } else {
        const payment = yield* openFunding(found.order, found.order.draft_deposit);
        if (payment.amount > 0)
          yield* carryOut([
            yield* emailBuyer(id, { about: "draft", parcel: null, payment: payment.id }),
          ]);
      }
      return yield* getDraft({ id });
    }),
  );
});
