import type * as Orders from "@repo/orders-contract/site";

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };

/** The staff operations of the Orders module, for clients that do not install the Runtime. */
export type ModuleOperations = {
  list: Declares<Orders.OrderList, Orders.OrderPage>;
  get: Declares<Orders.OrderLookup, Orders.StaffOrder | null>;
  /** Uses the revision that staff saw. */
  update: Declares<Orders.OrderChange, Orders.OrderUpdate>;
  /** A private link for the buyer. It replaces the last one and works for a day. */
  issueLink: Declares<Orders.OrderLookup, Orders.OrderLink | null>;
  /** Tries to take goods back into stock again, after that has failed for good. */
  restock: Declares<Orders.OrderLookup, { readonly started: boolean }>;
};
