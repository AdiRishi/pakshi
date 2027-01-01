import type { SiteCall } from "../calling/calls.ts";
import type { Decoded } from "../data/decode.ts";

type CommerceCall = Extract<
  SiteCall,
  {
    readonly _tag:
      | `invoices.${string}`
      | `pricing.${string}`
      | `stock.${string}`
      | `taxes.${string}`
      | `couriers.${string}`
      | "orders.request_return"
      | "orders.decide_return"
      | "shop.orders.requestReturn"
      | "orders.inspect_return"
      | "orders.review_refund"
      | "orders.approve_refund"
      | "orders.refunds"
      | "orders.check_refund"
      | "orders.retry_refund"
      | "shop.orders.respond"
      | "orders.review_edit"
      | "orders.submit_edit"
      | "orders.decide_edit"
      | "orders.revisions"
      | "orders.review_revision"
      | "orders.apply_revision"
      | "orders.claims"
      | "orders.replace"
      | "orders.exchange_choices"
      | "orders.review_exchange"
      | "orders.exchange"
      | "orders.drafts"
      | "orders.draft_choices"
      | "orders.draft"
      | "orders.save_draft"
      | "orders.review_draft"
      | "orders.submit_draft"
      | "orders.cancel_draft"
      | "orders.slips"
      | "orders.correct_tracking"
      | "orders.step_back"
      | "orders.arrival_seen"
      | "orders.mark_delivered"
      | "catalogue.availability"
      | "shop.open_checkout"
      | "shop.sales"
      | "shop.sales_over_time"
      | "shop.export_orders"
      | "shop.export_sales"
      | "shop.orders.get"
      | "orders.get"
      | "orders.list"
      | "orders.history"
      | "orders.funding"
      | "ways_to_pay.save_deposit"
      | "shop.deliveries"
      | "shop.save_delivery"
      | "shop.try_delivery"
      | "shop.delete_delivery"
      | "shop.count_tagged"
      | "shop.zones"
      | "shop.save_zone"
      | "shop.delete_zone";
  }
>;

declare const contracts: {
  [Call in CommerceCall as Call["_tag"]]: {
    input: Decoded<Call["payloadSchema"]["Encoded"]>;
    output: Decoded<Call["successSchema"]["Encoded"]>;
  };
};

// The spread makes TypeScript emit plain properties without bundling the RPC schemas.
const operations = () => ({ ...contracts });
export type Calls = ReturnType<typeof operations>;
export type Method<Name extends keyof Calls> = (
  input: Calls[Name]["input"],
) => Promise<Calls[Name]["output"]>;
