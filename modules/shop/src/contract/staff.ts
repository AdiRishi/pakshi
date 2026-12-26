import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import { CodeCalls } from "./staff/codes.ts";
import { DeliveryCalls } from "./staff/deliveries.ts";
import { PriceCalls } from "./staff/prices.ts";
import { ProductsFileCalls } from "./staff/products-file.ts";
import { ProductCalls } from "./staff/products.ts";
import { SalesCalls } from "./staff/sales.ts";
import { StockCalls } from "./staff/stock.ts";

export { ProductsFileCalls };

/** What staff can ask the shop. Each part of it has a file of its own. */
export const ShopStaffCalls = ProductCalls.merge(
  ProductsFileCalls,
  PriceCalls,
  StockCalls,
  CodeCalls,
  DeliveryCalls,
  SalesCalls,
);

type StaffCall = RpcGroup.Rpcs<typeof ShopStaffCalls>;
/** What one of these calls brings, as in `StaffInput<"shop.sales">`. */
export type StaffInput<Name extends StaffCall["_tag"]> = Rpc.Payload<
  Rpc.ExtractTag<StaffCall, Name>
>;
/** What one of them answers. */
export type StaffOutput<Name extends StaffCall["_tag"]> = Rpc.Success<
  Rpc.ExtractTag<StaffCall, Name>
>;
