import { destroySite, findOwned } from "@repo/deploy";
import { Prompt } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";

import { AsJson } from "../output.ts";
import { withSite } from "../with-site.ts";

export class NotConfirmed extends Schema.TaggedError<
  NotConfirmed,
  { readonly brand: unique symbol }
>("@pakshi/cli/NotConfirmed")("NotConfirmed", { site: Schema.String, what: Schema.String }) {
  override get message() {
    return `Nothing was deleted. This would delete ${this.what} for good. To do it, run \`pakshi destroy --confirm ${this.site}\`.`;
  }
}

export const destroy = ({ confirm }: { readonly confirm: string | null }) =>
  withSite(
    Effect.fnUntraced(function* ({ name }) {
      const owned = yield* findOwned(name);
      const what = owned.words.join(", ");
      const stdio = yield* Stdio.Stdio;
      const canAsk = !(yield* AsJson) && (yield* stdio.stdinIsTerminal);
      const answer =
        confirm === null && canAsk
          ? yield* Prompt.run(
              Prompt.String({
                message: `This deletes ${what} for good. Type ${name} to go on`,
              }),
            )
          : confirm;
      if (answer !== name) return yield* new NotConfirmed({ site: name, what });
      yield* destroySite(owned);
      return { text: `Deleted ${what}.`, data: { deleted: owned.words } };
    }),
  );
