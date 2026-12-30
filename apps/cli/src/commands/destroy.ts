import { describeLeftWebhooks, destroySite, findOwned } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { confirmWith } from "../confirm.ts";
import { day } from "../day.ts";
import { withSiteOrProject } from "../with-site.ts";

export const destroy = ({ confirm }: { readonly confirm: string | null }) =>
  withSiteOrProject(
    Effect.fnUntraced(function* ({ name }) {
      const owned = yield* findOwned(name);
      const what = owned.words.join(", ");
      yield* confirmWith(confirm, {
        site: name,
        command: "npx pakshi destroy",
        what: `delete ${what} for good`,
      });
      const { webhooks, address } = yield* destroySite(owned);
      return {
        text: [`Deleted ${what}.`, ...describeLeftWebhooks(webhooks, address)].join("\n\n"),
        data: { deleted: owned.words, webhooks },
      };
    }),
    Effect.fnUntraced(function* ({ cloud, name, params }) {
      yield* confirmWith(confirm, {
        site: name,
        command: "npx pakshi destroy",
        what: `take ${name} offline now, and delete its records and files in a week`,
      });
      const { dataGoesAt } = yield* cloud.deletion.start({ params });
      return {
        text: `${name} is going offline. Pakshi Cloud will delete its data on ${day(dataGoesAt)} UTC. Until then, someone with permission to see and delete the site can restore it on the site's page. If a webhook stays at a payment provider after that, you get an email that says which.`,
        data: { deleted: [], dataGoesAt: dataGoesAt.toISOString() },
      };
    }),
  );
