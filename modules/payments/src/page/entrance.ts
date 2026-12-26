import { Call } from "@repo/module/runtime";
import { html, type NewCookie, show, type Page, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { Entrance, ScriptOptions } from "../provider/index.ts";
import { siteAddress } from "../site.ts";
import { writingFor } from "./look.ts";

/** JSON inside a script can't end it. */
const inScript = (value: ScriptOptions | string) =>
  JSON.stringify(value).replaceAll("<", "\\u003c");
const razorpay = "https://checkout.razorpay.com/v1/checkout.js";

/** Asks from time to time whether the money came, because a frame doesn't say so. */
const watch = (state: string, back: string) => `
setInterval(async () => {
  try {
    const answer = await fetch(${inScript(state)});
    if ((await answer.text()) !== "open") location.replace(${inScript(back)});
  } catch {}
}, 4000);`;

/** Leads the buyer to the provider, or shows its form in this page. They come back below `path`. */
export const showEntrance = Effect.fnUntraced(function* (
  visit: Visit,
  path: string,
  entrance: Entrance,
  cookies: readonly NewCookie[] = [],
) {
  const { say } = yield* writingFor(visit);
  const { name } = (yield* Call).release.definition;
  const site = yield* siteAddress;
  const back = new URL(`${path}/back`, site).href;
  const leaving = html`<p class="lead">${say("leavingWhy")}</p>`;

  const page = (): Page => {
    if (entrance.kind === "redirect")
      return {
        title: say("leaving"),
        body: html`${leaving}
          <p><a class="button" id="go" href="${entrance.url}" target="_top">${say("open")}</a></p>`,
        script: `top.location.replace(document.getElementById("go").href)`,
      };
    if (entrance.kind === "frame")
      return {
        title: say("embedded"),
        wide: true,
        body: html`<iframe
            class="provider"
            src="${entrance.url}"
            title="${say("embedded")}"
          ></iframe>
          <p><a class="button second" href="${back}">${say("havePaid")}</a></p>`,
        embeds: { origins: [new URL(entrance.url).origin] },
        script: watch(`${path}/state`, back),
      };
    const options = { ...entrance.options, name };
    return {
      title: say("embedded"),
      body: html`${leaving}
        <p><button id="open" type="button">${say("open")}</button></p>
        <p><a href="${back}">${say("havePaid")}</a></p>`,
      embeds: { origins: ["https://*.razorpay.com"], script: razorpay },
      script: `
const back = ${inScript(back)};
const open = () => new Razorpay({
  ...${inScript(options)},
  handler: () => location.replace(back),
}).open();
document.getElementById("open").onclick = open;
open();`,
    };
  };
  return yield* show(visit, { ...page(), cookies });
});
