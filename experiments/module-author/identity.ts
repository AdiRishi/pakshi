import { Context } from "effect"

export class Customer extends Context.Service<Customer, { id: string }>()(
  "identity/Customer",
) {}
