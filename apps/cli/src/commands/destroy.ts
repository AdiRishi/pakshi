import { describeLeftWebhooks, destroySite, findOwned } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { waitUntilDone } from "../cloud/wait.ts";
import { confirmWith } from "../confirm.ts";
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
    Effect.fnUntraced(function* (project) {
      const { cloud, name, params } = project;
      yield* confirmWith(confirm, {
        site: name,
        command: "npx pakshi destroy",
        what: `take ${name} offline now, and delete its records and files in a week`,
      });
      const { dataGoesAt } = yield* cloud.deletion.start({ params });
      yield* waitUntilDone(project);
      const until = dataGoesAt.toISOString();
      return {
        text: `${name} is offline. Its data goes on ${until.slice(0, 10)}. Until then, someone with permission to delete the site can restore it on the site's page. If a webhook stays at a payment provider after that, you get an email that says which.`,
        data: { deleted: [], dataGoesAt: until },
      };
    }),
  );
