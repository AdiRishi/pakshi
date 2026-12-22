import { Customer } from "../identity.ts"
import { api } from "./contract.ts"
import { membershipStatus } from "./membership-status.ts"

export { api }

export const handlers = api.toLayer({
  current: () => Customer.use(({ id }) => membershipStatus(id)),
})
