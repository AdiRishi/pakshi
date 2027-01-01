import { choosing, defineModule, type Module } from "@repo/module/runtime";

import { orders as contract, OrdersAsked } from "../contract/orders.ts";
import { customerHistory } from "../customers/history.ts";
import { countForPeople } from "../customers/orders-of.ts";
import { orderFunding } from "../orders/funding.ts";
import { oneOrder } from "../orders/present.ts";
import {
  cancelOrder,
  changeBuyer,
  correctInvoice,
  prepareCancel,
  replaceLink,
} from "../staff/change.ts";
import { claims, replace, sendAgain } from "../staff/claims.ts";
import { draftChoices, getDraft, saveDraft, reviewDraft, cancelDraft } from "../staff/drafts.ts";
import { reviewEdit, submitEdit, decideEdit } from "../staff/edits.ts";
import { exchange, exchangeChoices, reviewExchange } from "../staff/exchanges.ts";
import { allOrders, chooseOrders, countWaiting, listDrafts, listOrders } from "../staff/list.ts";
import { orderThing } from "../staff/order-thing.ts";
import { showOrder, showSlips } from "../staff/orders.ts";
import {
  approveRefund,
  reviewRefund,
  checkPart,
  retryPart,
  orderRefunds,
} from "../staff/refunds.ts";
import { markArrivalSeen, markDelivered, reportParcel } from "../staff/report.ts";
import { requestReturn, decideReturn } from "../staff/requests.ts";
import {
  cancelParcel,
  cancelParcelAndRefund,
  inspectReturn,
  priceThings,
  takeBack,
  takeBackAndRefund,
} from "../staff/returns.ts";
import { applyRevision, reviewRevision, revisions } from "../staff/revisions.ts";
import { correctSent, markCollected, markReady, markSent, stepBack } from "../staff/send.ts";
import { submitDraft } from "../staff/submit-draft.ts";
import type { Services } from "./services.ts";

const { operations, chooses } = defineModule(contract, {
  migrations: [],
  chooses: { "orders.list": choosing(OrdersAsked, chooseOrders) },
  handlers: {
    claims,
    replace,
    exchange_choices: exchangeChoices,
    review_exchange: reviewExchange,
    exchange,
    drafts: listDrafts,
    draft_choices: draftChoices,
    draft: getDraft,
    save_draft: saveDraft,
    review_draft: reviewDraft,
    submit_draft: submitDraft,
    cancel_draft: cancelDraft,
    list: listOrders,
    waiting: countWaiting,
    history: customerHistory,
    of_people: countForPeople,
    get: showOrder,
    funding: orderFunding,
    slips: showSlips,
    send: markSent,
    correct_tracking: correctSent,
    ready: markReady,
    collected: markCollected,
    step_back: stepBack,
    review_edit: reviewEdit,
    submit_edit: submitEdit,
    decide_edit: decideEdit,
    revisions,
    review_revision: reviewRevision,
    apply_revision: applyRevision,
    correct_invoice: correctInvoice,
    change_buyer: changeBuyer,
    new_link: replaceLink,
    request_return: requestReturn,
    decide_return: decideReturn,
    inspect_return: inspectReturn,
    review_refund: reviewRefund,
    approve_refund: approveRefund,
    refunds: orderRefunds,
    check_refund: checkPart,
    retry_refund: retryPart,
    price_of: priceThings,
    mark_delivered: markDelivered,
    report: reportParcel,
    arrival_seen: markArrivalSeen,
    send_again: sendAgain,
    cancel_parcel: cancelParcel,
    cancel_parcel_and_refund: cancelParcelAndRefund,
    take_back: takeBack,
    take_back_and_refund: takeBackAndRefund,
    prepare_cancel: prepareCancel,
    cancel: cancelOrder,
    one: oneOrder,
    all: allOrders,
  },
});

/** What staff and the site's code do with orders. */
export const orders: Required<Pick<Module<Services>, "operations" | "things">> &
  Pick<Module<Services>, "chooses"> = {
  operations,
  ...(chooses && { chooses }),
  things: { order: orderThing },
};
