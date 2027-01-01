import type { Needs, PressedBy } from "@repo/definition";
import { requestHeaderName } from "@repo/definition/hosting";
import { handlerName, selectionPrefix, type HandleMessage, type Json } from "@repo/definition/wire";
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
)("SiteFailed", {
  handler: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

const Answer = Schema.Union([
  Schema.Struct({ ok: Schema.Json }),
  Schema.Struct({ failed: Schema.String, isUnknown: Schema.optionalKey(Schema.Literal(true)) }),
]);

/**
 * So often another version of the site may answer that it doesn't know a handler. While two versions
 * share the visitors, Cloudflare chooses one for each question, and only the newer can have it.
 */
const mostAsked = 50;

interface SiteOptions {
  readonly workflowAttempt?: (restart: boolean, at: number) => void;
  readonly studioPages?: Readonly<Record<string, string>>;
  /** Through a binding that says who asks, because anybody can reach the site. */
  readonly send: (request: Request) => Promise<Response>;
  /** Where visitors open the site. Its code makes links from it. */
  readonly address: string;
}

/** The site itself. `run` starts a handler from its `src/handlers`, or a function of a provider. */
export class Site extends Context.Service<
  Site,
  {
    readonly workflowAttempt?: SiteOptions["workflowAttempt"];
    readonly studioPages?: Readonly<Record<string, string>>;
    /** Where visitors open it, such as "https://millstreet.example". */
    readonly address: string;
    readonly run: (
      handler: string,
      input: Json,
      /** The button of the site that runs it. */
      button?: {
        readonly label: string;
        readonly needs: Needs;
        readonly record: NonNullable<PressedBy["record"]>;
      },
    ) => Effect.Effect<Json, SiteFailed, Call>;
  }
>()("@repo/module/Site") {
  static readonly layer = ({ send, address, studioPages, workflowAttempt }: SiteOptions) =>
    Layer.succeed(Site, {
      address,
      ...(studioPages && { studioPages }),
      ...(workflowAttempt && { workflowAttempt }),
      run: Effect.fnUntraced(
        function* (handler, input, button) {
          yield* note({ handler });
          const work = yield* CurrentWork;
          const { run, staff, pressedBy: pressed } = yield* Call;
          const by = staff ?? pressed;
          const record = button?.record ?? pressed?.record;
          const forReport =
            pressed?.forReport ||
            handler.startsWith(handlerName("report", "")) ||
            handler.startsWith(handlerName("tile", ""));
          const pressedBy: PressedBy | null =
            pressed?.selection !== undefined
              ? pressed
              : by && {
                  id: by.id,
                  name: by.name,
                  press: pressed?.press ?? crypto.randomUUID(),
                  button: button?.label ?? pressed?.button ?? null,
                  ...(record && { record }),
                  ...(forReport && { forReport }),
                  permissions: by.permissions,
                  hasAuthenticator: by.hasAuthenticator,
                  // A developer passes it everywhere, and would else find out online that the button lacks this.
                  passedSecondStep: button
                    ? by.passedSecondStep && permissionsOf(button.needs).some(asksForCode)
                    : (pressed?.passedSecondStep ?? false),
                };
          const failed = (message: string, cause?: unknown) =>
            new SiteFailed({ handler, message, cause });
          const unreachable = (cause: unknown) =>
            failed(
              `The site didn't run it. ${cause instanceof Error ? cause.message : ""}`.trim(),
              cause,
            );
          const ask = Effect.gen(function* () {
            const response = yield* Effect.tryPromise({
              try: () =>
                send(
                  new Request(new URL("/pakshi/handle", address), {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      ...(work && { [requestHeaderName]: work.request }),
                    },
                    body: JSON.stringify({
                      handler:
                        pressedBy?.selection !== undefined ? selectionPrefix + handler : handler,
                      input,
                      run,
                      pressedBy,
                    } satisfies HandleMessage),
                  }),
                ),
              catch: unreachable,
            });
            if (!response.ok)
              return yield* failed(`The site didn't run it. It answered ${response.status}.`);
            const text = yield* Effect.tryPromise({
              try: () => response.text(),
              catch: unreachable,
            });
            return yield* Schema.decodeEffect(Schema.fromJsonString(Answer))(text).pipe(
              Effect.mapError((cause) =>
                failed("The site gave an answer that Pakshi can't read.", cause),
              ),
            );
          });
          const answer = yield* ask.pipe(
            Effect.repeat({
              times: mostAsked - 1,
              while: (one) => "failed" in one && one.isUnknown === true,
            }),
          );
          if ("failed" in answer) return yield* failed(answer.failed);
          return answer.ok;
        },
        (effect, handler) => Effect.withSpan(effect, handler),
      ),
    });
}
