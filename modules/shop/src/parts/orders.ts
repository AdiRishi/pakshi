import type { Collections } from "@repo/data";
import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import { choosing, defineModule, type Module } from "@repo/module/runtime";
import type { PaymentsServices } from "@repo/payments";

import { orders as contract, OrdersAsked } from "../contract/orders.ts";
import { countForPeople } from "../customers/orders-of.ts";
import { orderFunding } from "../orders/funding.ts";
import { oneOrder } from "../orders/present.ts";
import { cancelOrder, changeBuyer, prepareCancel, replaceLink } from "../staff/change.ts";
import { allOrders, chooseOrders, countWaiting, listOrders } from "../staff/list.ts";
import { orderThing } from "../staff/order-thing.ts";
import { showOrder, showSlips } from "../staff/orders.ts";
import { markArrivalSeen, markDelivered, reportParcel, sendAgain } from "../staff/report.ts";
import {
  cancelParcel,
  cancelParcelAndRefund,
  priceThings,
  takeBack,
  takeBackAndRefund,
} from "../staff/returns.ts";
import { correctSent, markCollected, markReady, markSent, stepBack } from "../staff/send.ts";

const { operations, chooses } = defineModule(contract, {
  migrations: [],
  chooses: { "orders.list": choosing(OrdersAsked, chooseOrders) },
  handlers: {
    list: listOrders,
    waiting: countWaiting,
    of_people: countForPeople,
    get: showOrder,
    funding: orderFunding,
    slips: showSlips,
    send: markSent,
    correct_tracking: correctSent,
    ready: markReady,
    collected: markCollected,
    step_back: stepBack,
    change_buyer: changeBuyer,
    new_link: replaceLink,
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
export const orders: Required<
  Pick<Module<PaymentsServices | Collections | Files | Email>, "operations" | "things">
> &
  Pick<Module<PaymentsServices | Collections | Files | Email>, "chooses"> = {
  operations,
  ...(chooses && { chooses }),
  things: { order: orderThing },
};
