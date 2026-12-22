import { configure, type Offers } from "../checkout.ts"

export const offers = {
  "printed-guide": "shipment",
  "guided-course": "personalAccess",
  "library-monthly": "personalPlan",
} as const satisfies Offers

export const store = configure(offers, {
  orders: true,
  payments: true,
  access: true,
  auth: true,
  subscriptions: true,
  recurringBilling: true,
})
