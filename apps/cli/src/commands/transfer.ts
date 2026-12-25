import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { confirmWith } from "../confirm.ts";
import { withSiteOrProject } from "../with-site.ts";

class NobodyNamed extends Schema.TaggedError<NobodyNamed, { readonly brand: unique symbol }>(
  "@pakshi/cli/NobodyNamed",
)("NobodyNamed", {}) {
  override get message() {
    return "Name who should get the project: `npx pakshi transfer <email>`. `npx pakshi transfer --cancel` takes an offer back.";
  }
}

class OnlyOnCloud extends Schema.TaggedError<OnlyOnCloud, { readonly brand: unique symbol }>(
  "@pakshi/cli/OnlyOnCloud",
)("OnlyOnCloud", {}) {
  override get message() {
    return "This hands over a project on Pakshi Cloud. This site is in its owner's Cloudflare account. `pakshi backup` and `pakshi restore` bring it into another one.";
  }
}

export const transfer = ({
  email,
  cancel,
  confirm,
}: {
  readonly email: string | null;
  readonly cancel: boolean;
  readonly confirm: string | null;
}) =>
  withSiteOrProject(
    () => Effect.fail(new OnlyOnCloud()),
    Effect.fnUntraced(function* ({ cloud, name, params }) {
      if (cancel) {
        yield* cloud.transfer.cancel({ params });
        return {
          text: `Nobody can take over ${name} now.`,
          data: { email: null, url: null, until: null },
        };
      }
      if (email === null) return yield* new NobodyNamed();
      yield* confirmWith(confirm, {
        site: name,
        command: `npx pakshi transfer ${email}`,
        what: `let ${email} take over ${name}, with its data, secrets and source. You then lose it, unless they keep you as a developer`,
      });
      const offer = yield* cloud.transfer.offer({ params, payload: { email } });
      const until = offer.until.toISOString();
      return {
        text: `${offer.email} can take over ${name} with this link until ${until.slice(0, 10)}. It works for nobody else, and they also get it by email. Until they confirm it, nothing changes. To take the offer back, run \`npx pakshi transfer --cancel\`.\n${offer.url}`,
        data: { email: offer.email, url: offer.url, until },
      };
    }),
  );
