import { button, form, goOn, hidden, html, pageRoutes, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import { moneyText } from "../money-text.ts";
import { siteAddress } from "../site.ts";
import { onSite } from "../starting/addresses.ts";
import { forStaff } from "../texts/staff/index.ts";
import { pretendBank } from "./bank.ts";
import { inDatabase } from "./store.ts";

const ways = {
  pay: {},
  slow: { days: 3 },
  bounce: { days: 3, bounces: true },
} as const;
const find = Effect.fnUntraced(function* ({ url }: Visit) {
  const bank = pretendBank(yield* inDatabase);
  return { bank, checkout: yield* bank.findCheckout(url.pathname.split("/")[3] ?? "") };
});

const showBank = Effect.fnUntraced(function* (visit: Visit) {
  const { checkout } = yield* find(visit);
  const say = forStaff.in(visit.language);
  const isOpen = checkout && !checkout.closed && checkout.paidAt === null;
  const way = (name: keyof typeof ways) =>
    form(
      { to: visit.url.pathname },
      hidden("way", name),
      button(say(`pretend.${name}`), name === "pay" ? "main" : "second"),
    );
  return yield* show(visit, {
    title: say("pretend.title"),
    status: checkout ? 200 : 404,
    body: html`<p class="lead">${say("pretend.lead")}</p>
      ${checkout && html`<p><strong>${checkout.title}: ${moneyText(checkout, visit.language.locale)}</strong></p>`}
      ${isOpen ? [way("pay"), way("slow"), way("bounce")] : html`<p>${say("pretend.over")}</p>`}
      ${checkout && html`<p class="others"><a href="${checkout.returnUrl}">${say("pretend.leave")}</a></p>`}`,
  });
});

const answerBank = Effect.fnUntraced(function* (visit: Visit, answers: FormData) {
  const { bank, checkout } = yield* find(visit);
  if (!checkout) return yield* showBank(visit);
  const asked = answers.get("way");
  yield* bank.pay(checkout.id, asked === "slow" || asked === "bounce" ? ways[asked] : ways.pay);
  return yield* goOn(visit, onSite(checkout.returnUrl, yield* siteAddress).href);
});

const path = "/pakshi/pretend/:id";

/** The page of the pretend bank. Only a Runtime that simulates everything has it. */
export const pretendRoutes = pageRoutes([
  { method: "GET", path, answer: (visit) => Effect.orDie(showBank(visit)) },
  {
    method: "POST",
    path,
    answer: (visit, answers) => Effect.orDie(answerBank(visit, answers)),
  },
]);
