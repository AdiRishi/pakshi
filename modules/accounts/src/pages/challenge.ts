import { offline } from "@repo/definition/texts";
import { emailAction } from "@repo/definition/wire";
import { Call } from "@repo/module/runtime";
import { html, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

export const codeChallenge = Effect.fnUntraced(function* ({ language }: Visit) {
  if (!(yield* Call).release.definition.turnstile) return null;
  const say = offline.in(language);
  return {
    mount: html`<div
      data-native
      data-pakshi-verify="${emailAction}"
      data-checking="${say("checking")}"
      data-unavailable="${say("unavailable")}"
    >
      <noscript>${say("scriptsRequired")}</noscript><span role="alert"></span>
    </div>`,
    embeds: { origins: ["https://challenges.cloudflare.com"], script: "/pakshi/turnstile.js" },
  };
});
