import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { confirmWith } from "../confirm.ts";
import { withProject } from "../with-site.ts";

class NoOrganizationNamed extends Schema.TaggedError<
  NoOrganizationNamed,
  { readonly brand: unique symbol }
>("@pakshi/cli/NoOrganizationNamed")("NoOrganizationNamed", {}) {
  override get message() {
    return 'Run `npx pakshi transfer "Client sites"` with the receiving organization\'s name. Use `npx pakshi transfer --cancel` to withdraw an offer.';
  }
}

export const transfer = ({
  organization,
  cancel,
  confirm,
}: {
  readonly organization: string | null;
  readonly cancel: boolean;
  readonly confirm: string | null;
}) =>
  withProject(
    "This moves a project on Pakshi Cloud to another organization. This site is in its owner's Cloudflare account. `npx pakshi backup` and `npx pakshi restore` bring it into another one.",
    Effect.fnUntraced(function* ({ cloud, name, params }) {
      if (cancel) {
        yield* cloud.transfer.cancel({ params });
        return {
          text: `${name} stays in its organization.`,
          data: { organization: null, hasMoved: false },
        };
      }
      if (organization === null) return yield* new NoOrganizationNamed();
      yield* confirmWith(confirm, {
        site: name,
        command: `npx pakshi transfer ${JSON.stringify(organization)}`,
        what: `transfer ${name} to ${organization} with its data, secrets and source. Once the site moves, the previous organization loses access and the deploy keys stop working`,
      });
      const moved = yield* cloud.transfer.start({ params, payload: { organization } });
      return {
        text: moved.hasMoved
          ? `${name} now belongs to ${moved.organization}. Its address and data stay the same.`
          : `Pakshi emailed the owners of ${moved.organization}. An owner can accept ${name} at ${moved.url}. Until then, nothing changes. \`npx pakshi transfer --cancel\` takes that back.`,
        data: moved,
      };
    }),
  );
