import type { LeftWebhook } from "@repo/definition/deployment-api";

/** What somebody has to delete by hand after a site is gone. `null` if its Runtime couldn't say. */
export const describeLeftWebhooks = (
  webhooks: readonly (typeof LeftWebhook.Type)[] | null,
  address: string,
) =>
  webhooks === null
    ? [
        `Pakshi's Runtime didn't answer, so it couldn't delete its webhook at the payment provider. If people paid with Stripe, open Developers there, then Webhooks, and delete the one for ${address}/pakshi/webhooks/stripe.`,
      ]
    : webhooks.map(
        ({ provider, account, url }) =>
          `${provider} still has a webhook of this site, because the site had no working key for the account ${account}. Open Developers there, then Webhooks, and delete the one for ${url}.`,
      );
