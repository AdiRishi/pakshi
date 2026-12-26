import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { confirmWith } from "../confirm.ts";
import { withProject } from "../with-site.ts";

class NoTeamNamed extends Schema.TaggedError<NoTeamNamed, { readonly brand: unique symbol }>(
  "@pakshi/cli/NoTeamNamed",
)("NoTeamNamed", {}) {
  override get message() {
    return 'Name the team that gets the project: `npx pakshi transfer "Client sites"`. `npx pakshi transfer --cancel` keeps it in its own.';
  }
}

export const transfer = ({
  team,
  cancel,
  confirm,
}: {
  readonly team: string | null;
  readonly cancel: boolean;
  readonly confirm: string | null;
}) =>
  withProject(
    "This moves a project on Pakshi Cloud to another team. This site is in its owner's Cloudflare account. `npx pakshi backup` and `npx pakshi restore` bring it into another one.",
    Effect.fnUntraced(function* ({ cloud, name, params }) {
      if (cancel) {
        yield* cloud.transfer.cancel({ params });
        return { text: `${name} stays in its team.`, data: { team: null, hasMoved: false } };
      }
      if (team === null) return yield* new NoTeamNamed();
      yield* confirmWith(confirm, {
        site: name,
        command: `npx pakshi transfer ${JSON.stringify(team)}`,
        what: `give ${name} to the team ${team}, with its data, secrets and source. Whoever isn't in that team can't open it any more, and its deploy keys end`,
      });
      const moved = yield* cloud.transfer.start({ params, payload: { team } });
      return {
        text: moved.hasMoved
          ? `${name} is in the team ${moved.team} now. Its site goes on as it was.`
          : `A lead of ${moved.team} can take ${name} over at ${moved.url}, and has an email about it. Until then, nothing changes. \`npx pakshi transfer --cancel\` takes that back.`,
        data: moved,
      };
    }),
  );
