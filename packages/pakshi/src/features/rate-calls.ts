import type { SiteCall } from "../calling/calls.ts";
import type { Decoded } from "../data/decode.ts";

type ExpandedCall = Extract<
  SiteCall,
  {
    readonly _tag:
      | `taxes.${string}`
      | `couriers.${string}`
      | "catalogue.availability"
      | "shop.open_checkout"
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
  [Call in ExpandedCall as Call["_tag"]]: {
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
