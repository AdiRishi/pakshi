import type { Locale } from "./locale";

const en = {
  title: "Request a date",
  signInIntro: "Sign in so you can come back and see which date we confirm.",
  intro:
    "Offer the dates that suit your group. We'll look for a walk leader and confirm one of them.",
  datesInMind: "Already have dates in mind?",

  places: "How many people are coming?",
  placesInvalid: "Enter a whole number from 1 to 100.",
  dates: "Which dates suit you?",
  chosen: (count: number, limit: number) =>
    count === 0 ? `Choose up to ${limit} dates.` : `${count} of ${limit} dates chosen`,
  allChosen: (limit: number) => `All ${limit} dates chosen. Remove one to choose another.`,
  datesMissing: "Choose at least one date.",
  datesPast: "Remove any date that isn't after today.",
  previousMonth: "Previous month",
  nextMonth: "Next month",
  remove: "Remove",

  send: "Send request",
  resend: "Retry request",
  notices: {
    retry: "We didn't get a reply. Retry to check your request without sending it twice.",
    invalid: "We couldn't accept this request. Check the group size and dates, then send it again.",
    conflict: "You already sent this request with different details. We kept the original.",
    limited: "Too many requests came from your connection. Wait a minute, then send yours again.",
  },
  received: "Request received",
  receivedHint: "Your walk isn't booked yet. Check My bookings to see which date we confirm.",
  seeBookings: "See my bookings",

  myBookings: "My bookings",
  myBookingsIntro: "The dates you've requested, and the ones we've confirmed.",
  loading: "Loading your bookings…",
  unavailable: "We couldn't load your bookings. Check your connection and try again.",
  none: "You haven't requested a date yet.",
  pending: "Waiting for confirmation",
  confirmed: (date: string) => `Confirmed for ${date}`,
  people: (count: number) => (count === 1 ? "1 person" : `${count} people`),
  requestedOn: (date: string) => `Requested on ${date}`,
  more: "Show earlier requests",
  loadingMore: "Loading…",
};

export type BookingMessages = typeof en;

const fr: BookingMessages = {
  title: "Demander une date",
  signInIntro: "Connectez-vous pour pouvoir revenir voir la date que nous confirmons.",
  intro:
    "Proposez les dates qui conviennent à votre groupe. Nous cherchons un guide et confirmons l'une d'elles.",
  datesInMind: "Vous avez déjà des dates en tête\u00a0?",

  places: "Combien de personnes viendront\u00a0?",
  placesInvalid: "Saisissez un nombre entier de 1 à 100.",
  dates: "Quelles dates vous conviennent\u00a0?",
  chosen: (count, limit) =>
    count === 0
      ? `Choisissez jusqu'à ${limit} dates.`
      : `${count} ${count === 1 ? "date choisie" : "dates choisies"} sur ${limit}`,
  allChosen: (limit) =>
    `Vous avez choisi ${limit} dates. Retirez-en une pour en choisir une autre.`,
  datesMissing: "Choisissez au moins une date.",
  datesPast: "Retirez les dates qui ne sont pas postérieures à aujourd'hui.",
  previousMonth: "Mois précédent",
  nextMonth: "Mois suivant",
  remove: "Retirer",

  send: "Envoyer la demande",
  resend: "Relancer l'envoi",
  notices: {
    retry:
      "Nous n'avons pas reçu de réponse. Relancez l'envoi pour vérifier votre demande sans l'envoyer deux fois.",
    invalid:
      "Nous n'avons pas pu accepter cette demande. Vérifiez la taille du groupe et les dates, puis renvoyez-la.",
    conflict:
      "Vous avez déjà envoyé cette demande avec d'autres informations. Nous avons conservé la première.",
    limited:
      "Votre connexion a envoyé trop de demandes. Attendez une minute, puis renvoyez la vôtre.",
  },
  received: "Demande reçue",
  receivedHint:
    "Votre balade n'est pas encore réservée. Consultez Mes réservations pour voir la date que nous confirmons.",
  seeBookings: "Voir mes réservations",

  myBookings: "Mes réservations",
  myBookingsIntro: "Les dates que vous avez demandées et celles que nous avons confirmées.",
  loading: "Chargement de vos réservations…",
  unavailable:
    "Vos réservations n'ont pas pu être chargées. Vérifiez votre connexion internet et réessayez.",
  none: "Vous n'avez pas encore demandé de date.",
  pending: "En attente de confirmation",
  confirmed: (date) => `Confirmée pour le ${date}`,
  people: (count) => (count === 1 ? "1 personne" : `${count} personnes`),
  requestedOn: (date) => `Demande envoyée le ${date}`,
  more: "Voir les demandes précédentes",
  loadingMore: "Chargement…",
};

export const bookingMessages: Record<Locale, BookingMessages> = { en, fr };
