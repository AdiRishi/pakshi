import { expectTypeOf } from "vitest";

import type { site } from "../../scripts/reference-site.ts";
import type { clientOf } from "../../src/client.ts";

/** The path of every method, such as "shop.orders.mine". A part that says `unavailable` has none. */
type Methods<Client> = {
  [K in Exclude<keyof Client & string, "unavailable">]: Client[K] extends (
    ...args: never[]
  ) => infer _Result
    ? K
    : Client[K] extends object
      ? `${K}.${Methods<Client[K]>}`
      : never;
}[Exclude<keyof Client & string, "unavailable">];

// The methods of a collection depend on its kind. Everything else has one implementation.
type Written = Methods<Omit<ReturnType<typeof clientOf>, "data" | "system">>;
type WrittenForBusiness = Methods<Omit<ReturnType<typeof clientOf>["system"], "data">>;

expectTypeOf<
  Exclude<Methods<Omit<typeof site, "data" | "system">>, Written>
>().toEqualTypeOf<never>();
expectTypeOf<
  Exclude<Methods<Omit<(typeof site)["system"], "data">>, WrittenForBusiness>
>().toEqualTypeOf<never>();
