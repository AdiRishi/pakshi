import type { Needs } from "@repo/definition";
import { requestHeaderName } from "@repo/definition/hosting";
import type { HandleMessage, Json } from "@repo/definition/wire";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Call } from "./calls/call.ts";
import { asksForCode } from "./calls/codes.ts";
import { permissionsOf } from "./calls/contract.ts";
import { CurrentWork, note } from "./log/work.ts";

/** The site's own code failed, or couldn't be reached. */
export class SiteFailed extends Schema.TaggedError<SiteFailed, { readonly brand: unique symbol }>(
  "@repo/module/SiteFailed",
)("SiteFailed", { handler: Schema.String, message: Schema.String }) {}

const Answer = Schema.Union([
  Schema.Struct({ ok: Schema.Json }),
  Schema.Struct({ failed: Schema.String }),
]);

interface SiteOptions {
  readonly send: (request: Request) => Promise<Response>;
  /** Proves to the site that Pakshi is asking, because anybody can reach the site. */
  readonly secret: string;
  /** Where visitors open the site. Its code makes links from it. */
  readonly address: string;
}

/** The site itself. `run` starts a handler from its `src/handlers`, or a function of a provider. */
export class Site extends Context.Service<
  Site,
  {
    /** Where visitors open it, such as "https://millstreet.example". */
    readonly address: string;
    readonly run: (
      handler: string,
      input: Json,
      /** The button of the site that runs it. */
      button?: { readonly label: string; readonly needs: Needs },
    ) => Effect.Effect<Json, SiteFailed, Call>;
  }
>()("@repo/module/Site") {
  static readonly layer = ({ send, secret, address }: SiteOptions) =>
    Layer.succeed(Site, {
      address,
      run: Effect.fnUntraced(
        function* (handler, input, button) {
          yield* note({ handler });
          const work = yield* CurrentWork;
          const { run, staff, pressedBy: pressed } = yield* Call;
          const by = staff ?? pressed;
          const pressedBy = by && {
            id: by.id,
            name: by.name,
            press: pressed?.press ?? crypto.randomUUID(),
            button: button?.label ?? pressed?.button ?? null,
            permissions: by.permissions,
            hasAuthenticator: by.hasAuthenticator,
            // A developer passes it everywhere, and would else find out online that the button lacks this.
            passedSecondStep:
              by.passedSecondStep && permissionsOf(button?.needs ?? []).some(asksForCode),
          };
          const failed = (message: string) => new SiteFailed({ handler, message });
          const text = yield* Effect.tryPromise({
            try: async () => {
              const response = await send(
                new Request(new URL("/pakshi/handle", address), {
                  method: "POST",
                  headers: {
                    Authorization: `Bearer ${secret}`,
                    "Content-Type": "application/json",
                    ...(work && { [requestHeaderName]: work.request }),
                  },
                  body: JSON.stringify({ handler, input, run, pressedBy } satisfies HandleMessage),
                }),
              );
              if (!response.ok) throw new Error(`It answered ${response.status}.`);
              return response.text();
            },
            catch: (error) =>
              failed(`The site didn't run it. ${error instanceof Error ? error.message : ""}`),
          });
          const answer = yield* Schema.decodeEffect(Schema.fromJsonString(Answer))(text).pipe(
            Effect.mapError(() => failed("The site gave an answer that Pakshi can't read.")),
          );
          if ("failed" in answer) return yield* failed(answer.failed);
          return answer.ok;
        },
        (effect, handler) => Effect.withSpan(effect, handler),
      ),
    });
}
