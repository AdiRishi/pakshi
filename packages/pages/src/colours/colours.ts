import { Database, staffRefusal, type Module, type Refusal } from "@repo/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { ChosenColours as Chosen, ColourStaffCalls } from "./contract.ts";
import type { ChosenColours } from "./palette.ts";

const isColour = (text: string | null) => text === null || /^#[\da-f]{6}$/iu.test(text);

/** The colours of Pakshi's own pages, which staff choose. */
export class Colours extends Context.Service<
  Colours,
  {
    readonly read: Effect.Effect<ChosenColours>;
    readonly save: (colours: ChosenColours) => Effect.Effect<void, Refusal>;
  }
>()("@repo/pages/Colours") {
  static readonly layer = Layer.effect(
    Colours,
    Effect.gen(function* () {
      const { sql } = yield* Database;
      const find = SqlSchema.findOneOption({
        Request: Schema.Void,
        Result: Chosen,
        execute: () => sql`SELECT accent, background FROM pages_colours`,
      });
      return Colours.of({
        read: find().pipe(
          Effect.map(Option.getOrElse(() => ({ accent: null, background: null }))),
          Effect.orDie,
        ),
        save: Effect.fn("Colours.save")(function* ({ accent, background }) {
          if (!isColour(accent) || !isColour(background))
            return yield* staffRefusal("invalid", {
              en: 'Write a colour as in "#1d4ed8".',
              fr: "Écrivez une couleur comme « #1d4ed8 ».",
            });
          yield* sql`INSERT INTO pages_colours (only_row, accent, background)
            VALUES (1, ${accent}, ${background}) ON CONFLICT (only_row) DO UPDATE
            SET accent = excluded.accent, background = excluded.background`.pipe(Effect.orDie);
        }),
      });
    }),
  );
}

/** Answers Studio. Needs `Colours`. */
export const colourCallsLayer = ColourStaffCalls.toLayer(
  Effect.map(Colours, ({ read, save }) => ({
    "site.read_colours": () => read,
    "site.save_colours": (colours: ChosenColours) => Effect.as(save(colours), null),
  })),
);

export const pagesModule: Module = {
  id: "pages",
  staff: ColourStaffCalls,
  migrations: [
    [
      `CREATE TABLE pages_colours (
        only_row INTEGER PRIMARY KEY CHECK (only_row = 1), accent TEXT, background TEXT) STRICT`,
    ],
  ],
};
