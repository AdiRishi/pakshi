import type { Order } from "pakshi";
import { expectTypeOf } from "vitest";

import type { Ask } from "../../src/calling/calls.ts";

declare const ask: Ask;
const order = await ask("orders.one", { id: "order-1" });
expectTypeOf(order).toEqualTypeOf<Order | null>();

// @ts-expect-error The business looks up an order by ID.
await ask("orders.one", { link: "receipt-link" });
// @ts-expect-error Only staff can open a full account.
await ask("accounts.open", { id: "tess" });
// @ts-expect-error A raw operation name cannot bypass the installed module's contract.
await ask("school-bookings.book", {});
