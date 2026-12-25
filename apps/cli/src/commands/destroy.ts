import { destroySite, findOwned } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { confirmWith } from "../confirm.ts";
import { withSite } from "../with-site.ts";

export const destroy = ({ confirm }: { readonly confirm: string | null }) =>
  withSite(
    Effect.fnUntraced(function* ({ name }) {
      const owned = yield* findOwned(name);
      const what = owned.words.join(", ");
      yield* confirmWith(confirm, {
        site: name,
        command: "pakshi destroy",
        what: `delete ${what} for good`,
      });
      const { webhooks, address } = yield* destroySite(owned);
      const byHand =
        webhooks === null
          ? [
              `Pakshi's Runtime didn't answer, so it couldn't delete its webhook at the payment provider. If people paid with Stripe, open Developers there, then Webhooks, and delete the one for ${address}/pakshi/webhooks/stripe.`,
            ]
          : webhooks.map(
              ({ provider, account, url }) =>
                `${provider} still has a webhook of this site, because the site had no working key for the account ${account}. Open Developers there, then Webhooks, and delete the one for ${url}.`,
            );
      return {
        text: [`Deleted ${what}.`, ...byHand].join("\n\n"),
        data: { deleted: owned.words, webhooks },
      };
    }),
  );
