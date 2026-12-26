import type { TextLanguage, Words } from "@repo/module/runtime";

import { Cause, type Decision, type EndedReason, type UnusableReason } from "./books/rows.ts";
import { Alert, Note } from "./books/story.ts";
import { dateText, momentText, moneyText } from "./money-text.ts";
import { readableAccount } from "./provider-tools/account.ts";
import type { Amount, Reason } from "./provider/index.ts";

/**
 * Everything that staff read about what happened, in both languages. The books keep only what it was
 * and its values.
 */

const sum = (amount: Amount): Words => ({
  en: moneyText(amount, "en"),
  fr: moneyText(amount, "fr"),
});

/** Joins sentences, and leaves out those that there is nothing to say for. */
const together = (...parts: readonly (Words | null)[]): Words => {
  const inLanguage = (language: TextLanguage) =>
    parts.flatMap((part) => part?.[language] ?? []).join(" ");
  return { en: inLanguage("en"), fr: inLanguage("fr") };
};

/** The words of a bank or a provider stay as they are. */
const inBrackets = (said: string | null): Words | null =>
  said === null ? null : { en: `(${said})`, fr: `(${said})` };

/** After "the money arrived, but". */
export const unusableWords = {
  paid_already: { en: "it was paid already", fr: "c'était déjà payé" },
  cancelled: { en: "it was cancelled in the meantime", fr: "c'était annulé entre-temps" },
  terms_changed: {
    en: "the price or the thing changed in the meantime",
    fr: "le prix ou l'offre avait changé entre-temps",
  },
  owned: { en: "they have this for good already", fr: "cette personne l'a déjà pour toujours" },
  same_plan: { en: "they have this plan already", fr: "cette personne a déjà cet abonnement" },
  other_plan: {
    en: "another plan for the same thing began in the meantime",
    fr: "un autre abonnement pour la même chose avait commencé entre-temps",
  },
  older_plan_changed: {
    en: "the plan that it replaces changed in the meantime",
    fr: "l'abonnement à remplacer avait changé entre-temps",
  },
  plan_over: { en: "the subscription was over", fr: "l'abonnement était terminé" },
  place_gone: { en: "the place was gone", fr: "la place n'était plus libre" },
  sold_out: {
    en: "something in the order was sold out",
    fr: "un article de la commande était épuisé",
  },
  undeliverable: { en: "it can't be delivered any more", fr: "ce n'est plus disponible" },
} satisfies Record<UnusableReason, Words>;

const arrivedBut = (because: UnusableReason): Words => ({
  en: `The money arrived, but ${unusableWords[because].en}.`,
  fr: `L'argent est arrivé, mais ${unusableWords[because].fr}.`,
});

const reasons = {
  nobody_paid: { en: "Nobody paid.", fr: "Personne n'a payé." },
  not_needed: { en: "It was no longer needed.", fr: "Ce n'était plus nécessaire." },
  declined: { en: "The bank didn't pay.", fr: "La banque n'a pas payé." },
  needs_buyer: {
    en: "The bank wants the buyer to approve it.",
    fr: "La banque veut l'accord de l'acheteur.",
  },
  agreement_over: {
    en: "The card can't be used any more.",
    fr: "La carte n'est plus utilisable.",
  },
  refund_returned: {
    en: "The buyer's bank sent it back.",
    fr: "La banque de l'acheteur l'a renvoyé.",
  },
  refused: { en: "The payment provider refused.", fr: "Le prestataire de paiement a refusé." },
} satisfies Record<Reason["because"], Words>;

const reasonWords = ({ because, said }: Reason) => together(reasons[because], inBrackets(said));

const endings = {
  refunded: {
    en: "It ended, because the money went back.",
    fr: "Terminé, car l'argent a été remboursé.",
  },
  not_renewed: { en: "It ended as planned.", fr: "Terminé comme prévu." },
  payment_failed: {
    en: "It ended, because the next payment never came.",
    fr: "Terminé, car le paiement suivant n'est jamais arrivé.",
  },
  removed: { en: "It ended.", fr: "Terminé." },
} satisfies Record<EndedReason, Words>;

const decisionWords = (amount: Amount, decided: typeof Decision.Type): Words => {
  const { en, fr } = sum(amount);
  return {
    won: {
      en: `The bank decided for you, and you have ${en} again. The bookkeeper's file has it on the day of that decision.`,
      fr: `La banque vous a donné raison, et vous avez de nouveau ${fr}. Le fichier du comptable l'indique au jour de cette décision.`,
    },
    lost: {
      en: `The bank decided for the buyer, who keeps ${en}.`,
      fr: `La banque a donné raison à l'acheteur, qui garde ${fr}.`,
    },
  }[decided];
};

/** Why money went back. */
export const causeWords = Cause.match({
  site: () => ({ en: "The website asked for it.", fr: "Le site l'a demandé." }),
  staff: ({ name }) => ({
    en: `${name} asked for it in Studio.`,
    fr: `Demandé par ${name} dans Studio.`,
  }),
  unusable: ({ because }) => arrivedBut(because),
  dispute: ({ amount, decided }) => {
    const { en, fr } = sum(amount);
    return together(
      {
        en: `The buyer asked their bank for ${en}, and the bank took it.`,
        fr: `L'acheteur a réclamé ${fr} à sa banque, et la banque a repris l'argent.`,
      },
      decided && decisionWords(amount, decided),
    );
  },
  dashboard: ({ amount, provider }) => {
    const { en, fr } = sum(amount);
    return {
      en: `Somebody gave ${en} back at ${provider}.`,
      fr: `Quelqu'un a remboursé ${fr} chez ${provider}.`,
    };
  },
  forgotten: ({ amount, provider }) => {
    const { en, fr } = sum(amount);
    return {
      en: `Pakshi gave ${en} back with ${provider}, and a backup that was put back since doesn't know why.`,
      fr: `Pakshi a remboursé ${fr} avec ${provider}, et la sauvegarde remise en place depuis ne dit pas pourquoi.`,
    };
  },
});

export const noteWords = Note.match({
  started: ({ title }) => ({
    en: `Somebody wants to pay for “${title}”.`,
    fr: `Quelqu'un veut payer « ${title} ».`,
  }),
  on_its_way: () => ({
    en: "The money is on its way from the bank.",
    fr: "L'argent est en route depuis la banque.",
  }),
  arrived: () => ({ en: "The money arrived.", fr: "L'argent est arrivé." }),
  nothing_to_pay: () => ({ en: "There was nothing to pay.", fr: "Il n'y avait rien à payer." }),
  unusable: ({ because }) =>
    together(arrivedBut(because), { en: "All of it goes back.", fr: "Tout est remboursé." }),
  not_paid: ({ reason }) => reasonWords(reason),
  cancelled_unpaid: () => ({
    en: "It was cancelled before it was paid.",
    fr: "Annulé avant d'être payé.",
  }),
  found: ({ provider }) => ({
    en: `${provider} says that this was paid, and Pakshi didn't know. It may be from before a backup was put back.`,
    fr: `Selon ${provider}, ceci est payé, et Pakshi l'ignorait. Cela date peut-être d'avant le retour d'une sauvegarde.`,
  }),

  going_back: ({ amount, cause }) => {
    const { en, fr } = sum(amount);
    return together({ en: `${en} goes back.`, fr: `Remboursement de ${fr}.` }, causeWords(cause));
  },
  went_back: ({ amount }) => {
    const { en, fr } = sum(amount);
    return { en: `${en} went back.`, fr: `${fr} ont été remboursés.` };
  },
  given_by_hand: ({ staff }) => ({
    en: `${staff} gave the money back by hand.`,
    fr: `Remboursé à la main par ${staff}.`,
  }),
  taken_back: ({ cause }) => causeWords(cause),
  counted: ({ amount }) => {
    const { en, fr } = sum(amount);
    return {
      en: `Pakshi still had to give ${en} of that back, so it doesn't send it again.`,
      fr: `Pakshi devait encore rembourser ${fr} de cette somme, et ne l'enverra donc pas une seconde fois.`,
    };
  },
  owed_again: ({ amount }) => {
    const { en, fr } = sum(amount);
    return {
      en: `The buyer still has to get ${en} of that, so Pakshi sends it now.`,
      fr: `L'acheteur doit encore récupérer ${fr} de cette somme. Pakshi les envoie maintenant.`,
    };
  },
  was_marked: ({ staff, amount, provider }) => {
    const { en, fr } = sum(amount);
    return {
      en: `${staff} says that the ${en} from ${provider} was for the refund that was marked as given back. The buyer still has to get the other ${en}, so Pakshi sends it now.`,
      fr: `Selon ${staff}, les ${fr} de ${provider} étaient pour le remboursement déjà marqué comme fait. L'acheteur doit encore récupérer les autres ${fr}. Pakshi les envoie maintenant.`,
    };
  },
  left_as_it_is: ({ staff }) => ({
    en: `${staff} left it as it is.`,
    fr: `${staff} n'a rien changé.`,
  }),
  dispute_decided: ({ amount, decided }) => decisionWords(amount, decided),
  cancelled: ({ cause }) => together({ en: "It was cancelled.", fr: "Annulé." }, causeWords(cause)),

  starts_later: () => ({
    en: "They chose a plan that starts later.",
    fr: "Un abonnement qui commence plus tard a été choisi.",
  }),
  took_over: () => ({
    en: "It took the place of the older plan.",
    fr: "Il a pris la place de l'ancien abonnement.",
  }),
  charged: ({ card }) => ({
    en: `Pakshi asked the bank for the money: ${card}.`,
    fr: `Pakshi a demandé l'argent à la banque : ${card}.`,
  }),
  link_sent: () => ({
    en: "The buyer got an email with a link to pay for the next period.",
    fr: "L'acheteur a reçu par e-mail un lien pour payer la période suivante.",
  }),
  card_changed: ({ card }) => ({
    en: `The buyer changed the card to ${card}.`,
    fr: `L'acheteur a changé de carte : ${card}.`,
  }),
  card_forgotten: () => ({
    en: "The buyer wants to use another card for the next payment.",
    fr: "L'acheteur veut utiliser une autre carte pour le prochain paiement.",
  }),
  needs_buyer: () => ({
    en: "The buyer paid for something that Pakshi doesn't know, so they approve the next payment themselves.",
    fr: "L'acheteur a payé quelque chose que Pakshi ne connaît pas. Il validera donc lui-même le prochain paiement.",
  }),
  paused: () => ({
    en: "Money that was paid for this went back. It goes on, and nothing is charged until somebody here has decided.",
    fr: "De l'argent payé pour ceci a été repris. L'abonnement continue, et rien n'est débité avant votre décision.",
  }),
  stopped: ({ by }) =>
    ({
      buyer: {
        en: "The buyer stopped it, so it won't renew.",
        fr: "L'acheteur l'a arrêté. Il ne sera pas renouvelé.",
      },
      site: {
        en: "The website stopped it, so it won't renew.",
        fr: "Le site l'a arrêté. Il ne sera pas renouvelé.",
      },
    })[by],
  stopped_by_staff: ({ staff, now }) =>
    now
      ? { en: `${staff} ended it in Studio.`, fr: `${staff} y a mis fin dans Studio.` }
      : {
          en: `${staff} stopped it in Studio, so it won't renew.`,
          fr: `${staff} l'a arrêté dans Studio. Il ne sera pas renouvelé.`,
        },
  kept: () => ({
    en: "The buyer keeps it after all, so it renews.",
    fr: "Finalement, l'acheteur le garde. Il sera renouvelé.",
  }),
  over: ({ because }) => endings[because],
});

/** What only a person can decide or do, and what that is. */
export const alertWords = (alert: Alert | null, timeZone: string): Words => {
  if (!alert)
    return {
      en: "Pakshi can't read this one. Look at your payment provider whether anything is open.",
      fr: "Pakshi n'arrive pas à lire ceci. Vérifiez chez votre prestataire si quelque chose reste ouvert.",
    };
  return Alert.match(alert, {
    taken_back: ({ cause, pauses, beyond }) =>
      together(
        causeWords(cause),
        beyond
          ? {
              en: "That is more than was left of this payment, so the buyer may have some of it twice.",
              fr: "C'est plus que ce qui restait de ce paiement. L'acheteur en a donc peut-être reçu une partie deux fois.",
            }
          : null,
        cause._tag === "dispute" && cause.decided === null
          ? {
              en: "You can object at your payment provider.",
              fr: "Vous pouvez contester chez votre prestataire de paiement.",
            }
          : null,
        {
          en: "What they bought isn't cancelled. Decide whether to cancel it, give back the rest, or leave it as it is.",
          fr: "L'achat n'est pas annulé. Décidez de l'annuler, de rembourser le reste ou de ne rien changer.",
        },
        pauses
          ? {
              en: "The membership waits for that. Until then it goes on, and nothing is charged.",
              fr: "L'abonnement attend votre décision. D'ici là, il continue et rien n'est débité.",
            }
          : null,
      ),
    which_refund: ({ amount, provider, marked, owed }) => {
      const { en, fr } = sum(amount);
      const at = ({ since }: { since: number }, language: TextLanguage) =>
        momentText(since, language, timeZone);
      return together(
        {
          en: `Somebody gave ${en} back at ${provider}, and two refunds of this payment have that amount.`,
          fr: `Quelqu'un a remboursé ${fr} chez ${provider}, et deux remboursements de ce paiement ont ce montant.`,
        },
        {
          en: `One is from ${at(marked, "en")}, and it was marked as given back before.`,
          fr: `L'un date du ${at(marked, "fr")}, et il était déjà marqué comme fait.`,
        },
        causeWords(marked.cause),
        {
          en: `The other one is from ${at(owed, "en")}.`,
          fr: `L'autre date du ${at(owed, "fr")}.`,
        },
        causeWords(owed.cause),
        {
          en: `Which one was it at ${provider}? If it was the marked one, the buyer still has to get the other one.`,
          fr: `Lequel des deux a été fait chez ${provider} ? Si c'est celui qui était marqué, l'acheteur doit encore recevoir l'autre.`,
        },
      );
    },
    won_back: ({ amount }) => {
      const { en, fr } = sum(amount);
      return {
        en: `The bank decided for you, and you have ${en} again. What they bought was cancelled in the meantime. Decide whether to give this money back or keep it.`,
        fr: `La banque vous a donné raison, et vous avez de nouveau ${fr}. L'achat a été annulé entre-temps. Décidez de rembourser cette somme ou de la garder.`,
      };
    },
    unknown_money: ({ amount, provider, email, reference }) => {
      const { en, fr } = sum(amount);
      return {
        en: `${email ?? "Somebody"} paid ${en} with ${provider}, and Pakshi doesn't know what for. That can happen after a backup was put back. Look for ${reference} at ${provider}. Then give the money back there, or give them what they paid for.`,
        fr: `${email ?? "Quelqu'un"} a payé ${fr} avec ${provider}, et Pakshi ne sait pas pourquoi. Cela peut arriver après le retour d'une sauvegarde. Cherchez ${reference} chez ${provider}. Remboursez-y ensuite l'argent, ou donnez ce qui a été payé.`,
      };
    },
    refund_failed: ({ amount, reason, triesAgain }) => {
      const { en, fr } = sum(amount);
      return together(
        { en: `${en} couldn't go back.`, fr: `Le remboursement de ${fr} a échoué.` },
        reasonWords(reason),
        triesAgain
          ? { en: "Pakshi tries again.", fr: "Pakshi réessaie." }
          : {
              en: "Give it back another way, for example by bank transfer, and then say at the payment that it's done.",
              fr: "Remboursez autrement, par exemple par virement, puis indiquez-le sur la page du paiement.",
            },
      );
    },
    refund_unclear: ({ amount, said }) => {
      const { en, fr } = sum(amount);
      return together(
        {
          en: `${en} should go back, and Pakshi can't tell whether it did. It keeps looking.`,
          fr: `${fr} doivent être remboursés, et Pakshi ne sait pas si c'est fait. Il continue de vérifier.`,
        },
        inBrackets(said),
      );
    },
    refund_short: ({ amount, gave, asked, provider }) => {
      const [missing, sent, wanted] = [sum(amount), sum(gave), sum(asked)];
      return {
        en: `${provider} gave ${sent.en} back, and Pakshi asked for ${wanted.en}. Look there whether the other ${missing.en} went back too. Then say at the payment that it's done, or try again.`,
        fr: `${provider} a remboursé ${sent.fr}, et Pakshi avait demandé ${wanted.fr}. Vérifiez là-bas si les ${missing.fr} restants sont remboursés. Indiquez-le ensuite sur la page du paiement, ou réessayez.`,
      };
    },
    refund_over: ({ gave, asked, provider }) => {
      const [sent, wanted] = [sum(gave), sum(asked)];
      return {
        en: `${provider} gave ${sent.en} back, and only ${wanted.en} was still due. Compare the refunds of this payment at ${provider}.`,
        fr: `${provider} a remboursé ${sent.fr}, alors qu'il ne restait que ${wanted.fr} à rembourser. Comparez les remboursements de ce paiement chez ${provider}.`,
      };
    },
    refund_slow: ({ amount, provider, since }) => {
      const { en, fr } = sum(amount);
      return {
        en: `${en} has been on its way back since ${dateText(since, "en", timeZone)}. ${provider} may be waiting for money in your account there, so look at your balance.`,
        fr: `Le remboursement de ${fr} est en route depuis le ${dateText(since, "fr", timeZone)}. ${provider} attend peut-être de l'argent sur votre compte. Vérifiez votre solde là-bas.`,
      };
    },
    refund_by_hand: ({ amount, provider, account }) => {
      const { en, fr } = sum(amount);
      const known = account && readableAccount(account);
      const name = known ? `, ${known}` : "";
      return together(
        account === null
          ? {
              en: `Pakshi can't send money back with ${provider}.`,
              fr: `Pakshi ne peut pas rembourser avec ${provider}.`,
            }
          : {
              en: `This was paid to your older account at ${provider}${name}.`,
              fr: `Ceci a été payé sur votre ancien compte chez ${provider}${name}.`,
            },
        {
          en: `Sign in there and give ${en} back. Then say at the payment that it's done.`,
          fr: `Connectez-vous-y et remboursez ${fr}. Indiquez-le ensuite sur la page du paiement.`,
        },
      );
    },
    payment_unclear: ({ said }) => ({
      en: `Pakshi can't find out whether this was paid. It keeps looking. (${said})`,
      fr: `Pakshi n'arrive pas à savoir si ceci est payé. Il continue de vérifier. (${said})`,
    }),
    wrong_amount: ({ provider, has, asked }) => {
      const [there, wanted] = [sum(has), sum(asked)];
      return {
        en: `${provider} has ${there.en} for this, and Pakshi asked for ${wanted.en}, so nothing was delivered. Give the ${there.en} back at ${provider}.`,
        fr: `${provider} a reçu ${there.fr} pour ceci, et Pakshi avait demandé ${wanted.fr}. Rien n'a donc été livré. Remboursez ${there.fr} chez ${provider}.`,
      };
    },
    other_account: ({ account, current }) => {
      const [before, now] = [readableAccount(account), readableAccount(current)];
      return together(
        before !== null && now !== null
          ? {
              en: `This was opened with the account ${before}, and your keys are for ${now} now.`,
              fr: `Ceci a été ouvert avec le compte ${before}, et vos clés sont maintenant celles de ${now}.`,
            }
          : {
              en: "This was opened with another account, and your keys have changed since.",
              fr: "Ceci a été ouvert avec un autre compte, et vos clés ont changé depuis.",
            },
        {
          en: "Set the old keys again until it's paid or over.",
          fr: "Remettez les anciennes clés jusqu'à la fin de ce paiement.",
        },
      );
    },
    page_refused: ({ provider, said }) =>
      together(
        {
          en: `${provider} refused to open its payment page, so this couldn't be paid.`,
          fr: `${provider} a refusé d'ouvrir sa page de paiement, donc ceci n'a pas pu être payé.`,
        },
        inBrackets(said),
      ),
    keys_refused: ({ provider, said }) =>
      together(
        {
          en: `Pakshi can't work with ${provider} at the moment, so nobody can pay.`,
          fr: `Pakshi ne peut pas travailler avec ${provider} en ce moment, donc personne ne peut payer.`,
        },
        inBrackets(said),
      ),
    compare_by_hand: ({ provider, since }) => ({
      en: `A backup was put back, and ${provider} can't say what was paid since ${dateText(since, "en", timeZone)}. Compare its list with the one here.`,
      fr: `Une sauvegarde a été remise en place, et ${provider} ne peut pas dire ce qui a été payé depuis le ${dateText(since, "fr", timeZone)}. Comparez sa liste avec celle d'ici.`,
    }),
  });
};
