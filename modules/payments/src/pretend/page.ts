import { button, form, goOn, hidden, html, pageRoutes, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import { moneyText } from "../money-text.ts";
import { SiteAddress } from "../providers.ts";
import { onSite } from "../starting/addresses.ts";
import { pretendBank } from "./bank.ts";
import { inDatabase } from "./store.ts";

const words = {
  en: {
    title: "Pretend to pay",
    lead: "No money moves. This page takes the place of the payment provider on your computer.",
    pay: "Pay",
    slow: "Pay, and the money takes 3 days",
    bounce: "Pay, and the bank says no after 3 days",
    leave: "Go back without paying",
    over: "This page is closed.",
  },
  fr: {
    title: "Faire semblant de payer",
    lead: "Aucun argent ne bouge. Cette page remplace le prestataire de paiement sur votre ordinateur.",
    pay: "Payer",
    slow: "Payer, et l'argent met 3 jours",
    bounce: "Payer, et la banque refuse après 3 jours",
    leave: "Revenir sans payer",
    over: "Cette page est fermée.",
  },
};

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
  const { texts, tag } = visit.language;
  const say = words[texts];
  const isOpen = checkout && !checkout.closed && checkout.paidAt === null;
  const way = (name: keyof typeof ways) =>
    form(
      { to: visit.url.pathname },
      hidden("way", name),
      button(say[name], name === "pay" ? "main" : "second"),
    );
  return yield* show(visit, {
    title: say.title,
    status: checkout ? 200 : 404,
    body: html`<h1>${say.title}</h1>
      <p class="lead">${say.lead}</p>
      ${checkout && html`<p><strong>${checkout.title}: ${moneyText(checkout, tag)}</strong></p>`}
      ${isOpen ? [way("pay"), way("slow"), way("bounce")] : html`<p>${say.over}</p>`}
      ${checkout && html`<p class="others"><a href="${checkout.returnUrl}">${say.leave}</a></p>`}`,
  });
});

const answerBank = Effect.fnUntraced(function* (visit: Visit, answers: FormData) {
  const { bank, checkout } = yield* find(visit);
  if (!checkout) return yield* showBank(visit);
  const asked = answers.get("way");
  yield* bank.pay(checkout.id, asked === "slow" || asked === "bounce" ? ways[asked] : ways.pay);
  return yield* goOn(visit, onSite(checkout.returnUrl, yield* SiteAddress).href);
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
