import type { Locale } from "./locale";

const en = {
  audioWalks: "Audio walks",
  intro:
    "Field recordings from the places we walk, with a note on what to listen for. The first stop of every walk is free.",
  metaDescription: "Field recordings from our walks. The first stop of every walk is free.",
  firstStopFree: (price: string) => `First stop free, then ${price}`,
  unlocked: "Unlocked",
  passOnly: "First stop free, then with the library pass",
  hearFirst: "Hear the first stop",
  listenToWalk: "Hear this walk",
  carryOn: "Carry on listening",

  free: "Free",
  unlock: (title: string) => `${title} is locked. See how to unlock it.`,
  play: (title: string) => `Play ${title}`,
  pause: (title: string) => `Pause ${title}`,
  loading: "Loading the recording…",
  position: (title: string) => `Position in ${title}`,
  playFailed: "This recording didn't play. Check your connection, then press play again.",

  visited: "I've been here",
  journal: "Your walk journal",
  journalProgress: (visited: number, total: number) => `${visited} of ${total} stops visited`,
  journalHint:
    "Tick off each stop when you get there. We keep your journal in your account, so you can pick it up on another phone.",
  journalFailed: "We couldn't save that. Check your connection and try again.",

  unlockWalk: "Unlock every stop",
  buyWalk: "This walk",
  buyWalkHint: "Pay once and keep every stop.",
  pass: "Monthly library pass",
  passHint: "Every audio walk for a month. We never renew it for you.",
  buyFor: (price: string) => `Buy for ${price}`,
  passFor: (price: string) => `Get a month for ${price}`,
  alreadyBought: "Already bought it?",
  signIn: "Sign in",
  signInToBuy: "Sign in to buy",
  signInToListen: "Sign in to listen",
  signInHint: "We keep what you buy in your account, so you can play it on any device.",
  signedInAs: (email: string) => `Signed in as ${email}`,
  reportProblem: "Report a problem",
  checkoutId: "Checkout ID",
  checkoutHint:
    "Copy the ID from your checkout page so the club can check your purchase. Leave it blank to report only this visit.",
  invalidCheckout: "Check the ID or leave it blank.",
  getReference: "Get a support reference",
  reporting: "Checking access…",
  reportFailed: "We couldn't get a reference. Check your connection and try again.",
  shareReference: "Give this reference to the club within 24 hours.",
  back: "Back",
  openingPayment: "Opening payment…",
  purchaseUnanswered:
    "We didn't get a reply. Try again to check your purchase. You won't be charged twice.",
  purchaseRefused: "We couldn't start this payment. Nothing was charged. Try again later.",
  tryAgain: "Try again",

  map: "Printed map",
  mapHint:
    "The Harbour Loop route on paper, with all three stops marked. Collect it at the Ferry steps. You don't need an account.",
  preferPaper: "Prefer paper? Order the printed map",

  myWalks: "My audio walks",
  myWalksIntro: "Everything you can play, on any device you sign in on.",
  noWalks: "You haven't unlocked an audio walk yet.",
  browse: "See the audio walks",
  loadingWalks: "Loading your audio walks…",
  walksUnavailable: "We couldn't load your audio walks. Check your connection and try again.",
  passUntil: (date: string) => `Paid until ${date}. You only pay again if you renew.`,
  passFrom: (date: string) => `Starts on ${date}.`,
  passEnds: (date: string) => `Ends on ${date}. You can keep listening until then.`,
  renewFor: (price: string) => `Add a month for ${price}`,
  endPass: "End my pass",
  endPassCheck: (date: string) =>
    `You can listen until ${date}. After that you'd need to buy a new pass. You can't undo this.`,
  confirmEnd: "End pass",
  keepPass: "Keep pass",
  endingPass: "Ending…",
  endPassFailed: "We couldn't end your pass. Check your connection and try again.",
};

export type AudioMessages = typeof en;

const fr: AudioMessages = {
  audioWalks: "Balades audio",
  intro:
    "Des sons enregistrés là où nous marchons, avec une note pour guider votre écoute. La première étape de chaque balade est gratuite.",
  metaDescription:
    "Des sons enregistrés sur nos balades. La première étape de chaque balade est gratuite.",
  firstStopFree: (price) => `Première étape gratuite, puis ${price}`,
  unlocked: "Débloquée",
  passOnly: "Première étape gratuite, puis avec le pass",
  hearFirst: "Écouter la première étape",
  listenToWalk: "Écouter cette balade",
  carryOn: "Reprendre l'écoute",

  free: "Gratuit",
  unlock: (title) => `${title} est verrouillée. Voir comment la débloquer.`,
  play: (title) => `Écouter ${title}`,
  pause: (title) => `Mettre ${title} en pause`,
  loading: "Chargement de l'enregistrement…",
  position: (title) => `Position dans ${title}`,
  playFailed:
    "Cet enregistrement n'a pas pu être lu. Vérifiez votre connexion internet, puis relancez la lecture.",

  visited: "Étape visitée",
  journal: "Votre carnet de balade",
  journalProgress: (visited, total) =>
    `${visited} ${visited > 1 ? "étapes visitées" : "étape visitée"} sur ${total}`,
  journalHint:
    "Cochez chaque étape à votre arrivée. Votre carnet est conservé dans votre compte, et vous le retrouvez sur un autre téléphone.",
  journalFailed:
    "Cette étape n'a pas pu être enregistrée. Vérifiez votre connexion internet et réessayez.",

  unlockWalk: "Débloquer toutes les étapes",
  buyWalk: "Cette balade",
  buyWalkHint: "Payez une fois et gardez toutes les étapes.",
  pass: "Pass d'un mois",
  passHint: "Toutes les balades audio pendant un mois, sans renouvellement automatique.",
  buyFor: (price) => `Acheter pour ${price}`,
  passFor: (price) => `Un mois pour ${price}`,
  alreadyBought: "Déjà achetée\u00a0?",
  signIn: "Se connecter",
  signInToBuy: "Connectez-vous pour acheter",
  signInToListen: "Connectez-vous pour écouter",
  signInHint:
    "Vos achats sont conservés dans votre compte, et vous les écoutez sur tous vos appareils.",
  signedInAs: (email) => `Session ouverte avec ${email}`,
  reportProblem: "Signaler un problème",
  checkoutId: "Identifiant d'achat",
  checkoutHint:
    "Copiez l'identifiant de la page de paiement pour que le club vérifie votre achat. Laissez ce champ vide pour signaler uniquement cette visite.",
  invalidCheckout: "Vérifiez l'identifiant ou laissez ce champ vide.",
  getReference: "Obtenir une référence",
  reporting: "Vérification de l'accès…",
  reportFailed: "Impossible d'obtenir une référence. Vérifiez votre connexion et réessayez.",
  shareReference: "Transmettez cette référence au club dans les 24 heures.",
  back: "Retour",
  openingPayment: "Ouverture du paiement…",
  purchaseUnanswered:
    "Nous n'avons pas reçu de réponse. Réessayez pour vérifier votre achat. Vous ne serez pas débité deux fois.",
  purchaseRefused:
    "Le paiement n'a pas pu commencer. Vous n'avez pas été débité. Réessayez plus tard.",
  tryAgain: "Réessayer",

  map: "Carte imprimée",
  mapHint:
    "L'itinéraire de la Boucle du port sur papier, avec les trois étapes. À retirer à l'Escalier du bac, sans créer de compte.",
  preferPaper: "Vous préférez le papier\u00a0? Commander la carte imprimée",

  myWalks: "Mes balades audio",
  myWalksIntro: "Tout ce que vous pouvez écouter, sur chaque appareil où vous vous connectez.",
  noWalks: "Vous n'avez pas encore débloqué de balade audio.",
  browse: "Voir les balades audio",
  loadingWalks: "Chargement de vos balades audio…",
  walksUnavailable:
    "Vos balades audio n'ont pas pu être chargées. Vérifiez votre connexion internet et réessayez.",
  passUntil: (date) => `Payé jusqu'au ${date}. Vous ne payez à nouveau que si vous prolongez.`,
  passFrom: (date) => `Commence le ${date}.`,
  passEnds: (date) => `Se termine le ${date}. Vous pouvez écouter jusque-là.`,
  renewFor: (price) => `Ajouter un mois pour ${price}`,
  endPass: "Arrêter mon pass",
  endPassCheck: (date) =>
    `Vous pouvez écouter jusqu'au ${date}. Il faudra ensuite acheter un nouveau pass. Ce choix est définitif.`,
  confirmEnd: "Arrêter le pass",
  keepPass: "Garder le pass",
  endingPass: "Arrêt en cours…",
  endPassFailed:
    "Votre pass n'a pas pu être arrêté. Vérifiez votre connexion internet et réessayez.",
};

export const audioMessages: Record<Locale, AudioMessages> = { en, fr };
