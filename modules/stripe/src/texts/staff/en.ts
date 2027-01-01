export const en = {
  account:
    "The ID of your Stripe account, which starts with acct_. In Stripe, open Settings, then Account details.",
  secretKey:
    "In Stripe, open Developers, then API keys. Use a key starting with rk_ or sk_. Allow writes to Checkout Sessions, Customers, PaymentIntents, PaymentMethods, Refunds and Webhook Endpoints. Allow reads of SetupIntents, Charges, Disputes, Balance, Balance Transaction Sources, Payouts and the account. For Stripe Billing, also allow Pakshi to create products, create and cancel subscriptions, read invoices and their payments, and void unpaid renewal invoices.",
} as const;
