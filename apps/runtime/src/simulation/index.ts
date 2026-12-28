import { handlerName } from "@repo/definition/wire";
import { Site } from "@repo/module/runtime";
import { Providers } from "@repo/payments";
import { inDatabase, pretendBank, pretendProvider } from "@repo/payments/pretend";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { about } from "../providers.ts";

export const pretendProviders = Layer.effect(
  Providers,
  Effect.map(inDatabase, (store) => {
    const bank = pretendBank(store);
    return Providers.of({
      about,
      missing: () => Effect.succeed([]),
      get: Effect.fnUntraced(function* (name) {
        const {
          title = name,
          renewals = "by_link",
          refunds = false,
          charging,
          schedules,
        } = (yield* about(name)) ?? {};
        return {
          ...pretendProvider({ bank, byLink: renewals === "by_link", charging, schedules }),
          name: title,
          refunds,
        };
      }),
    });
  }),
);

/** The online site would forward these messages to the receiver configured in Studio. */
export const previewSite = Layer.effect(
  Site,
  Effect.map(Site, (site) =>
    Site.of({
      ...site,
      run: (handler, input, button) =>
        handler.startsWith(handlerName("provider", "webhooks."))
          ? Effect.succeed({ status: 200, answer: "", problem: null, after: null })
          : site.run(handler, input, button),
    }),
  ),
);
