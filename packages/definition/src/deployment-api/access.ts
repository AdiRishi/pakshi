import * as Context from "effect/Context";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as Schema from "effect/Schema";

import type { DeployerPurpose } from "./deployers.ts";

/** What was asked for can't be done. `refused` says why, and what to do. */
export class OrderRefused extends Schema.Error<OrderRefused, { readonly brand: unique symbol }>(
  "@repo/definition/OrderRefused",
)({ refused: Schema.String }, { httpApiStatus: 422 }) {}

/** Needs a deployer's key as a bearer token. To anyone else the address doesn't exist. */
export class OnlyDeployer extends HttpApiMiddleware.Service<OnlyDeployer>()(
  "@repo/definition/OnlyDeployer",
  { error: OrderRefused },
) {}

/** Which keys of Pakshi Cloud open a call, beside those for everything. */
export const AlsoFor = Context.Reference<readonly DeployerPurpose[]>("@repo/definition/AlsoFor", {
  defaultValue: () => [],
});

/** Refuses a property that the contract doesn't have, and lists every mistake at once. */
export const strictly = { onExcessProperty: "error", errors: "all" } as const;
