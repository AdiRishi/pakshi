import { inLanguages } from "../i18n/words.ts";
import type { MembershipLine } from "./data.ts";

type NextStep = NonNullable<MembershipLine["next"]>["what"];
type Renewal = MembershipLine["renewal"];

/** What the sentences about one subscription can name. */
interface Known {
  readonly amount: string;
  /** Such as "Stripe". */
  readonly provider: string;
  /** Such as "Visa 4242". */
  readonly card: string;
  readonly when: string;
  readonly paidUntil: string;
  readonly isFailing: boolean;
  readonly isOver: boolean;
}
interface Says {
  readonly title: (known: Known) => string;
  readonly text: (known: Known) => string;
}

export const words = inLanguages<{
  readonly buyer: string;
  readonly plan: string;
  readonly status: string;
  readonly unconfirmed: (when: string) => string;
  readonly unpaid: (when: string) => string;
  readonly mayBePaid: string;
  readonly turn: string;
  readonly turns: Readonly<Record<NextStep, (provider: string, isFailing: boolean) => string>>;
  readonly nobody: string;
  /** `MayBePaid` says the one that is left out. */
  readonly next: Readonly<Record<Exclude<NextStep, "find_out">, Says>>;
  readonly lists: Readonly<Record<"attention" | "running" | "stopped" | "over", string>>;
  readonly nobodyWaits: string;
  readonly nobodyWaitsWhy: string;
  readonly copyLink: string;
  readonly seePayment: string;
  readonly price: string;
  readonly paidUntil: string;
  readonly access: string;
  readonly accessOf: {
    readonly open: string;
    readonly notYet: string;
    readonly closed: string;
    readonly unlessPaid: string;
    readonly thenCloses: string;
    readonly opens: (when: string) => string;
    readonly since: (when: string) => string;
  };
  readonly agreement: string;
  readonly renews: string;
  readonly renewal: Readonly<Record<Renewal, (provider: string) => string>>;
  readonly paysWith: string;
  readonly allowed: string;
  readonly allowedUpTo: (amount: string, day: string) => string;
  readonly providerEnds: (provider: string) => string;
  readonly asked: (provider: string, when: string | null) => string;
}>({
  en: {
    buyer: "Buyer",
    plan: "Subscription",
    status: "Status",
    unconfirmed: (when) => `Not confirmed. Paid until ${when}`,
    unpaid: (when) => `Not paid yet. Ends: ${when}`,
    mayBePaid: "May be paid already",
    turn: "Who acts next",
    turns: {
      start: () => "Pakshi starts it",
      charge: (_, isFailing) => (isFailing ? "Pakshi tries again" : "Pakshi charges it"),
      warn: () => "Pakshi charges it",
      remind: () => "The buyer pays by link",
      pay: () => "The buyer has the link",
      approve: () => "The buyer goes on with it",
      collect: (provider) => `${provider} charges it`,
      collect_again: (provider) => `${provider} tries again`,
      enroll: (provider) => `${provider} confirms the renewal`,
      cancel: (provider) => `${provider} confirms the end`,
      confirm: (provider) => `${provider} confirms the payment`,
      find_out: () => "Pakshi asks the provider",
      decide: () => "You decide",
      go_on: () => "Pakshi ends the pause",
      end: () => "Nobody",
    },
    nobody: "Nobody",
    next: {
      start: {
        title: ({ when }) => `It starts: ${when}`,
        text: () => "The older one ends then.",
      },
      charge: {
        title: ({ isFailing, amount, card, when }) =>
          isFailing ? `Pakshi tries ${card} again: ${when}` : `Pakshi charges ${amount}: ${when}`,
        text: ({ isFailing, card, provider }) =>
          isFailing
            ? "The last payment failed. The buyer can also pay with the link in their email."
            : `It comes from ${card}, through ${provider}.`,
      },
      warn: {
        title: ({ when }) => `Pakshi tells the buyer about the next charge: ${when}`,
        text: ({ amount, card, paidUntil }) =>
          `Then it takes ${amount} from ${card}: ${paidUntil}.`,
      },
      remind: {
        title: ({ amount }) => `The buyer pays ${amount} by link`,
        text: ({ when }) =>
          `Pakshi emails the link: ${when}. Nothing is charged without the buyer.`,
      },
      pay: {
        title: ({ amount }) => `The buyer still has to pay ${amount}`,
        text: ({ when }) => `They have a link by email. If nobody pays, it ends: ${when}.`,
      },
      approve: {
        title: () => "The buyer has to say that it goes on",
        text: ({ when }) =>
          `They do that on their own page of the subscription. Until then nothing is charged, and it ends: ${when}.`,
      },
      collect: {
        title: ({ provider, amount, when }) => `${provider} charges ${amount}: ${when}`,
        text: ({ provider, card }) =>
          `It comes from ${card}. ${provider} keeps the schedule and tries again if a payment fails.`,
      },
      collect_again: {
        title: ({ provider, card }) => `${provider} tries ${card} again`,
        text: ({ provider, when }) =>
          `The last payment failed, and ${provider} chooses the day. If nobody pays, it ends: ${when}.`,
      },
      enroll: {
        title: ({ provider }) => `${provider} has yet to confirm the renewal`,
        text: ({ amount, when }) =>
          `The next ${amount} is due: ${when}. Pakshi keeps asking until it has an answer.`,
      },
      cancel: {
        title: ({ provider }) => `${provider} has yet to confirm the end`,
        text: ({ isOver, when }) =>
          `${isOver ? "It is over here already." : `It lasts until then: ${when}.`} Pakshi keeps asking, and a payment that still arrives goes back.`,
      },
      confirm: {
        title: ({ provider }) => `${provider} has yet to confirm the payment`,
        text: () => "Nothing ends until there is an answer, so don't ask them to pay again.",
      },
      decide: {
        title: () => "You decide what happens",
        text: () => "Money was taken back. Until you decide, nothing is charged and nothing ends.",
      },
      go_on: {
        title: ({ when }) => `The pause is over: ${when}`,
        text: () => "Nothing is open and nothing is charged until then.",
      },
      end: {
        title: ({ when }) => `It ends: ${when}`,
        text: () => "Nothing more is charged.",
      },
    },
    lists: {
      attention: "Needs somebody",
      running: "Running",
      stopped: "Ending",
      over: "Over",
    },
    nobodyWaits: "Nothing needs you or a buyer",
    nobodyWaitsWhy: "Failed payments, open links and unanswered questions show up here.",
    copyLink: "Copy the payment link",
    seePayment: "See the payment",
    price: "Price",
    paidUntil: "Paid until",
    access: "Access",
    accessOf: {
      open: "Open",
      notYet: "Not yet",
      closed: "Closed",
      unlessPaid: "Ends then if nobody pays",
      thenCloses: "Ends then",
      opens: (when) => `Opens: ${when}`,
      since: (when) => `Since: ${when}`,
    },
    agreement: "Agreement",
    renews: "Renews",
    renewal: {
      automatic: (provider) => `Pakshi charges it through ${provider}`,
      by_link: () => "The buyer pays each time, by link",
      provider: (provider) => `${provider} charges it on its own schedule`,
      enrolling: (provider) => `${provider} will charge it on its own schedule`,
      stopping: () => "No more",
      held: () => "On hold until the buyer goes on with it",
      off: () => "No more",
      paid: () => "No more. All of it is paid.",
    },
    paysWith: "Charged to",
    allowed: "The buyer allowed",
    allowedUpTo: (amount, day) => `Up to ${amount} each time, on ${day}`,
    providerEnds: (provider) =>
      `${provider} has to confirm that billing has stopped. Any later charge goes back. What is paid already isn't refunded. You can refund the last payment on its own page.`,
    asked: (provider, when) =>
      when === null
        ? `The subscription has ended in Pakshi. ${provider} still has to confirm that billing has stopped.`
        : `${provider} is asked to stop. It ends: ${when}`,
  },
  fr: {
    buyer: "Acheteur",
    plan: "Abonnement",
    status: "État",
    unconfirmed: (when) => `Non confirmé. Payé jusqu'au ${when}`,
    unpaid: (when) => `Pas encore payé. Fin : ${when}`,
    mayBePaid: "Peut-être déjà payé",
    turn: "Qui agit ensuite",
    turns: {
      start: () => "Pakshi le démarre",
      charge: (_, isFailing) => (isFailing ? "Pakshi réessaie" : "Pakshi débite"),
      warn: () => "Pakshi débite",
      remind: () => "L'acheteur paie avec un lien",
      pay: () => "L'acheteur a le lien",
      approve: () => "L'acheteur le poursuit",
      collect: (provider) => `${provider} débite`,
      collect_again: (provider) => `${provider} réessaie`,
      enroll: (provider) => `${provider} confirme le renouvellement`,
      cancel: (provider) => `${provider} confirme la fin`,
      confirm: (provider) => `${provider} confirme le paiement`,
      find_out: () => "Pakshi interroge le prestataire",
      decide: () => "Vous décidez",
      go_on: () => "Pakshi finit la pause",
      end: () => "Personne",
    },
    nobody: "Personne",
    next: {
      start: {
        title: ({ when }) => `Début : ${when}`,
        text: () => "L'ancien abonnement se termine à ce moment-là.",
      },
      charge: {
        title: ({ isFailing, amount, card, when }) =>
          isFailing ? `Pakshi réessaie ${card} : ${when}` : `Pakshi débite ${amount} : ${when}`,
        text: ({ isFailing, card, provider }) =>
          isFailing
            ? "Le dernier paiement a échoué. L'acheteur peut aussi payer avec le lien de son e-mail."
            : `Le débit se fait sur ${card}, par ${provider}.`,
      },
      warn: {
        title: ({ when }) => `Pakshi annonce le prochain débit à l'acheteur : ${when}`,
        text: ({ amount, card, paidUntil }) =>
          `Ensuite, ${amount} débités sur ${card} : ${paidUntil}.`,
      },
      remind: {
        title: ({ amount }) => `L'acheteur paie ${amount} avec un lien`,
        text: ({ when }) => `Pakshi envoie le lien : ${when}. Rien n'est débité sans l'acheteur.`,
      },
      pay: {
        title: ({ amount }) => `L'acheteur doit encore payer ${amount}`,
        text: ({ when }) => `Le lien est dans son e-mail. Fin si personne ne paie : ${when}.`,
      },
      approve: {
        title: () => "L'acheteur doit dire qu'il continue",
        text: ({ when }) =>
          `Cela se fait sur sa propre page de l'abonnement. D'ici là, rien n'est débité. Fin sans réponse : ${when}.`,
      },
      collect: {
        title: ({ provider, amount, when }) => `${provider} débite ${amount} : ${when}`,
        text: ({ provider, card }) =>
          `Le débit se fait sur ${card}. ${provider} gère les dates et réessaie si un paiement échoue.`,
      },
      collect_again: {
        title: ({ provider, card }) => `${provider} réessaie ${card}`,
        text: ({ provider, when }) =>
          `Le dernier paiement a échoué, et ${provider} choisit le jour. Fin si personne ne paie : ${when}.`,
      },
      enroll: {
        title: ({ provider }) => `${provider} doit encore confirmer le renouvellement`,
        text: ({ amount, when }) =>
          `Prochain paiement de ${amount} : ${when}. Pakshi redemande jusqu'à la réponse.`,
      },
      cancel: {
        title: ({ provider }) => `${provider} doit encore confirmer la fin`,
        text: ({ isOver, when }) =>
          `${isOver ? "Ici, il est déjà terminé." : `Il dure jusque-là : ${when}.`} Pakshi redemande, et un paiement qui arrive encore est rendu.`,
      },
      confirm: {
        title: ({ provider }) => `${provider} doit encore confirmer le paiement`,
        text: () => "Rien ne se termine avant la réponse. Ne demandez pas un deuxième paiement.",
      },
      decide: {
        title: () => "Vous décidez de la suite",
        text: () => "De l'argent a été repris. Avant votre décision, rien n'est débité ni terminé.",
      },
      go_on: {
        title: ({ when }) => `La pause se termine : ${when}`,
        text: () => "D'ici là, rien n'est ouvert et rien n'est débité.",
      },
      end: {
        title: ({ when }) => `Fin : ${when}`,
        text: () => "Rien d'autre n'est débité.",
      },
    },
    lists: {
      attention: "À régler",
      running: "En cours",
      stopped: "Bientôt finis",
      over: "Terminés",
    },
    nobodyWaits: "Rien n'attend, ni vous ni un acheteur",
    nobodyWaitsWhy:
      "Les paiements échoués, les liens non payés et les questions sans réponse s'affichent ici.",
    copyLink: "Copier le lien de paiement",
    seePayment: "Voir le paiement",
    price: "Prix",
    paidUntil: "Payé jusqu'au",
    access: "Accès",
    accessOf: {
      open: "Ouvert",
      notYet: "Pas encore",
      closed: "Fermé",
      unlessPaid: "Fin à cette date si personne ne paie",
      thenCloses: "Fin à cette date",
      opens: (when) => `Ouverture : ${when}`,
      since: (when) => `Depuis : ${when}`,
    },
    agreement: "Accord",
    renews: "Renouvellement",
    renewal: {
      automatic: (provider) => `Pakshi débite par ${provider}`,
      by_link: () => "L'acheteur paie chaque fois avec un lien",
      provider: (provider) => `${provider} débite selon son propre calendrier`,
      enrolling: (provider) => `${provider} débitera selon son propre calendrier`,
      stopping: () => "Aucun",
      held: () => "Suspendu jusqu'à ce que l'acheteur continue",
      off: () => "Aucun",
      paid: () => "Aucun. Tout est payé.",
    },
    paysWith: "Débité sur",
    allowed: "Autorisé par l'acheteur",
    allowedUpTo: (amount, day) => `Jusqu'à ${amount} à la fois, le ${day}`,
    providerEnds: (provider) =>
      `${provider} doit confirmer l'arrêt des prélèvements. Tout prélèvement ultérieur est remboursé. Ce qui est déjà payé n'est pas remboursé. Vous pouvez rembourser le dernier paiement sur sa propre page.`,
    asked: (provider, when) =>
      when === null
        ? `L'abonnement a pris fin dans Pakshi. ${provider} doit encore confirmer l'arrêt des prélèvements.`
        : `L'arrêt est demandé à ${provider}. Fin : ${when}`,
  },
});
