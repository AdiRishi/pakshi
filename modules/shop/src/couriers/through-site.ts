import { handlerName } from "@repo/definition/wire";
import { Call, Settings, Site } from "@repo/module/runtime";
import { hideSecrets } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { CourierUnclear, Couriers } from "./service.ts";

/** A courier can ask several others for their prices. */
const patience = "25 seconds";
/** A label has one page. */
const mostBytes = 5_000_000;

const keysOf = Effect.fnUntraced(function* (courier: string) {
  const about = (yield* Call).release.definition.shop?.couriers?.[courier];
  return Object.keys(about?.secrets ?? {});
});

const loadLabel = Effect.fnUntraced(
  function* (url: string) {
    const response = yield* HttpClient.get(url);
    const label = new Uint8Array(yield* response.arrayBuffer);
    const isPdf = new TextDecoder().decode(label.subarray(0, 5)) === "%PDF-";
    if (response.status === 200 && isPdf && label.byteLength <= mostBytes) return label;
    return yield* new CourierUnclear({ message: "The label of the courier isn't a PDF." });
  },
  Effect.timeout(patience),
  Effect.catchTag(["HttpClientError", "TimeoutError"], () =>
    Effect.fail(new CourierUnclear({ message: "The label of the courier can't be loaded." })),
  ),
  Effect.provide(FetchHttpClient.layer),
  // An address with a signature opens the label for whoever has it, so no trace may keep it.
  Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
);

/** Those that a site brings run in the site, with the owner's keys. */
export const couriersThroughSite = Layer.effect(
  Couriers,
  Effect.gen(function* () {
    const site = yield* Site;
    const { get: setting } = yield* Settings;
    return Couriers.of({
      missing: (courier) =>
        Effect.flatMap(keysOf(courier), (keys) =>
          Effect.filter(keys, (key) => Effect.isFailure(setting(key))),
        ),
      ask: Effect.fnUntraced(
        function* (courier, question) {
          const keys = yield* keysOf(courier);
          const secrets = yield* Effect.all(
            Object.fromEntries(
              keys.map((key) => [key, Effect.map(setting(key), Redacted.value)] as const),
            ),
          );
          const handler = handlerName("provider", `courier.${courier}`);
          return yield* site.run(handler, { question, secrets }).pipe(Effect.timeout(patience));
        },
        Effect.catch((error) =>
          Effect.fail(
            new CourierUnclear({
              message:
                error._tag === "TimeoutError"
                  ? `The courier didn't answer in ${patience}.`
                  : hideSecrets(error.message),
            }),
          ),
        ),
      ),
      loadLabel,
    });
  }),
);
