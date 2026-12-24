import type { Question } from "@pakshi/forms";

import { describeSize, describeTypes } from "./files";
import type { Locale } from "./locale";

const en = {
  language: "English",
  calendar: "Walk calendar",
  calendarIntro: "Start times and meeting points for our upcoming walks. All times are UK time.",
  privateWalks: "Private walks",
  noWalks: "Next walk to be announced",
  noWalksHint: "New walks appear here as soon as the club publishes them.",
  planPrivateWalk: "Plan a private walk for your group",
  laterWalks: "Show later walks",
  onlyIn: { en: "In English", fr: "In French" },
  when: "Start",
  meetAt: "Meet at",
  distance: "Distance",
  leader: "Walk leader",
  route: "Route",
  setOff: "This walk has already set off.",
  pageNotFound: "This page doesn't exist",
  notFound: "This walk isn't on the calendar",
  notFoundHint: "It may have been withdrawn, or the address may be wrong.",
  seeCalendar: "See the walk calendar",
  unavailable: "The calendar didn't load",
  retry: "Try again",
  account: "Account",
  yourAccount: "Your account",
  checkingAccount: "Checking whether you're signed in…",
  accountUnavailable: "We couldn't load your account. Check your connection and try again.",
  scriptNeeded: "Enable JavaScript to sign in.",
  signIn: "Sign in",
  email: "Your email",
  sendCode: "Email me a code",
  sending: "Sending…",
  codeAhead: "Then enter your code",
  code: "Your six-digit code",
  codeHint: "Look for our email. The code works for 5 minutes.",
  signingIn: "Signing in…",
  changeEmail: "Use a different email",
  sendNewCode: "Send a new code",
  newCodeSent: "We sent another email. Use the code in the newest one.",
  signedInAs: "Signed in as",
  signOut: "Sign out",
  signingOut: "Signing out…",
  signOutFailed: "We couldn't sign you out. Check your connection and try again.",
  signInProblems: {
    emailInvalid: "Enter a full email address, such as name@example.com.",
    codeIncomplete: "Enter all six digits.",
    codeInvalid: "That code is wrong or has expired. Enter it again, or send a new one.",
    throttled: "Too many attempts. Wait a few minutes, then try again.",
    sendFailed: "We couldn't send the code. Check your connection and try again.",
    signInFailed: "We couldn't check the code. Check your connection and try again.",
    cookiesBlocked:
      "Your browser didn't keep you signed in. Allow cookies for this site, then send a new code.",
  },
  planWalk: "Plan a private walk",
  planWalkIntro: "We'll check when a walk leader is free and email you to confirm a date.",
  enquiriesClosed: "Group enquiries are currently closed.",
  formUnavailable: "The enquiry form didn't load",
  scriptNeededToSend: "Enable JavaScript to send your enquiry.",
  optional: "Optional",
  chooseOption: "Choose an option",
  charactersUsed: (used: number, limit: number) => `${used} of ${limit} characters`,
  chooseFile: "Choose a file",
  replaceFile: "Replace",
  removeFile: "Remove",
  fileLimits: (types: string, size: string) => `${types}, up to ${size}`,
  uploading: "Uploading…",
  cancelUpload: "Cancel",
  yes: "Yes",
  no: "No",
  firstStep: "Your enquiry",
  continue: "Continue",
  change: "Change",
  sendEnquiry: "Send enquiry",
  retryEnquiry: "Retry enquiry",
  enquiryNotices: {
    retry: "We didn't get a reply. Retry to check your request without sending it twice.",
    invalid: "Check the highlighted answers and try again.",
    changed: "Our questions have changed. Review your answers before sending.",
    conflict: "You already sent this request with different answers. We kept the original.",
    forbidden:
      "We couldn't verify this request. Use the browser you started with and allow cookies.",
    limited: "Too many requests came from your connection. Wait a minute, then send it again.",
  },
  requestReceived: "Request received",
  requestReceivedHint:
    "Your walk isn't booked yet. We'll check with a walk leader and email you about availability.",
  yourReference: "Your reference",
  planAnotherWalk: "Plan another walk",
  answerProblems: {
    required: "Answer this question.",
    requiredChoice: "Choose an option.",
    requiredTick: "Tick this box to continue.",
    integer: "Enter a whole number, using digits only.",
    number: "Enter a number, using digits only.",
    min: (limit: string) => `Enter ${limit} or more.`,
    max: (limit: string) => `Enter ${limit} or less.`,
    maxLength: (limit: string) => `Shorten your answer to ${limit} characters.`,
    email: "Enter a full email address, such as name@example.com.",
    phone: "Enter a full phone number, such as 020 7946 0018.",
    url: "Enter a full web address, such as https://example.com.",
    date: "Enter a full date, with the day, month and year.",
    file: "Choose a file.",
    fileType: (types: string) => `Choose a ${types} file.`,
    fileSize: (size: string) => `Choose a file no larger than ${size}.`,
    fileEmpty: "This file is empty. Choose another one.",
    fileRefused:
      "We can't accept this file. It may be damaged, locked with a password or saved under the wrong type. Save a new copy or choose another file.",
    fileLimited:
      "We can't take more files right now. Try again in an hour, when we've cleared the ones that weren't sent.",
    fileForbidden: "We couldn't verify this upload. Allow cookies for this site, then try again.",
    fileUnsent:
      "This file didn't upload. Check your connection and try again. If it still fails, choose the file again.",
    fileExpired:
      "We no longer have this file, because we only keep unsent files for an hour. Continue to upload it again, or choose another one.",
    other: "Check this answer.",
  },
  draft: "Draft preview",
  draftHint: "Visitors can't see this version until someone publishes it.",
  previewWithoutPhoto: "The photo can't be shown in this preview.",
  previewUsed: "This preview has expired",
  previewUsedHint: "Each preview opens once. Open a new one from Studio.",
  noTitle: "No title yet",
  noDate: "No start time yet",
  noMeetingPoint: "No meeting point yet",
  noName: "No name yet",
};

export type Messages = typeof en;

const fr: Messages = {
  language: "Français",
  calendar: "Calendrier des balades",
  calendarIntro:
    "Horaires et points de rendez-vous de nos prochaines balades. Les horaires sont à l'heure du Royaume-Uni.",
  privateWalks: "Balades privées",
  noWalks: "Prochaine balade à annoncer",
  noWalksHint: "Les nouvelles balades s'affichent ici dès que le club les publie.",
  planPrivateWalk: "Organiser une balade privée pour votre groupe",
  laterWalks: "Voir les balades suivantes",
  onlyIn: { en: "En anglais", fr: "En français" },
  when: "Départ",
  meetAt: "Rendez-vous",
  distance: "Distance",
  leader: "Guide",
  route: "Itinéraire",
  setOff: "Cette balade est déjà partie.",
  pageNotFound: "Cette page n'existe pas",
  notFound: "Cette balade n'est pas au calendrier",
  notFoundHint: "Elle a peut-être été retirée, ou l'adresse est incorrecte.",
  seeCalendar: "Voir le calendrier des balades",
  unavailable: "Le calendrier ne s'est pas chargé",
  retry: "Réessayer",
  account: "Compte",
  yourAccount: "Votre compte",
  checkingAccount: "Vérification de votre connexion…",
  accountUnavailable:
    "Votre compte n'a pas pu être chargé. Vérifiez votre connexion internet et réessayez.",
  scriptNeeded: "Activez JavaScript pour vous connecter.",
  signIn: "Se connecter",
  email: "Votre adresse e-mail",
  sendCode: "Recevoir un code",
  sending: "Envoi…",
  codeAhead: "Saisissez ensuite votre code",
  code: "Votre code à six chiffres",
  codeHint: "Consultez votre messagerie. Le code est valable 5 minutes.",
  signingIn: "Connexion…",
  changeEmail: "Utiliser une autre adresse",
  sendNewCode: "Envoyer un nouveau code",
  newCodeSent: "Nous avons envoyé un autre e-mail. Utilisez le code du plus récent.",
  signedInAs: "Session ouverte avec l'adresse",
  signOut: "Se déconnecter",
  signingOut: "Déconnexion…",
  signOutFailed: "La déconnexion a échoué. Vérifiez votre connexion internet et réessayez.",
  signInProblems: {
    emailInvalid: "Saisissez une adresse e-mail complète, par exemple nom@example.com.",
    codeIncomplete: "Saisissez les six chiffres.",
    codeInvalid:
      "Ce code est incorrect ou a expiré. Saisissez-le à nouveau ou demandez-en un autre.",
    throttled: "Trop de tentatives. Patientez quelques minutes, puis réessayez.",
    sendFailed: "Le code n'a pas pu être envoyé. Vérifiez votre connexion internet et réessayez.",
    signInFailed:
      "Le code n'a pas pu être vérifié. Vérifiez votre connexion internet et réessayez.",
    cookiesBlocked:
      "Votre navigateur n'a pas conservé la connexion. Autorisez les cookies pour ce site, puis demandez un nouveau code.",
  },
  planWalk: "Organiser une balade privée",
  planWalkIntro:
    "Nous cherchons un guide disponible, puis nous vous confirmons une date par e-mail.",
  enquiriesClosed: "Les demandes de groupe sont fermées pour le moment.",
  formUnavailable: "Le formulaire ne s'est pas chargé",
  scriptNeededToSend: "Activez JavaScript pour envoyer votre demande.",
  optional: "Facultatif",
  chooseOption: "Choisissez une option",
  charactersUsed: (used, limit) => `${used} caractères sur ${limit}`,
  chooseFile: "Choisir un fichier",
  replaceFile: "Remplacer",
  removeFile: "Retirer",
  fileLimits: (types, size) => `${types}, ${size} au plus`,
  uploading: "Envoi du fichier…",
  cancelUpload: "Annuler",
  yes: "Oui",
  no: "Non",
  firstStep: "Votre demande",
  continue: "Continuer",
  change: "Modifier",
  sendEnquiry: "Envoyer la demande",
  retryEnquiry: "Relancer l'envoi",
  enquiryNotices: {
    retry:
      "Nous n'avons pas reçu de réponse. Relancez l'envoi pour vérifier votre demande sans l'envoyer deux fois.",
    invalid: "Vérifiez les réponses signalées, puis réessayez.",
    changed: "Nos questions ont changé. Relisez vos réponses avant l'envoi.",
    conflict:
      "Vous avez déjà envoyé cette demande avec d'autres réponses. Nous avons conservé la première.",
    forbidden:
      "Nous n'avons pas pu vérifier cette demande. Utilisez le navigateur dans lequel vous l'avez commencée et autorisez les cookies.",
    limited:
      "Votre connexion a envoyé trop de demandes. Attendez une minute, puis renvoyez la vôtre.",
  },
  requestReceived: "Demande reçue",
  requestReceivedHint:
    "Votre balade n'est pas encore réservée. Nous consultons nos guides et vous écrivons au sujet des disponibilités.",
  yourReference: "Votre référence",
  planAnotherWalk: "Organiser une autre balade",
  answerProblems: {
    required: "Répondez à cette question.",
    requiredChoice: "Choisissez une option.",
    requiredTick: "Cochez cette case pour continuer.",
    integer: "Saisissez un nombre entier, en chiffres.",
    number: "Saisissez un nombre, en chiffres.",
    min: (limit) => `Saisissez un nombre supérieur ou égal à ${limit}.`,
    max: (limit) => `Saisissez un nombre inférieur ou égal à ${limit}.`,
    maxLength: (limit) => `Raccourcissez votre réponse à ${limit} caractères.`,
    email: "Saisissez une adresse e-mail complète, par exemple nom@example.com.",
    phone: "Saisissez un numéro de téléphone complet, par exemple 01 99 00 12 34.",
    url: "Saisissez une adresse web complète, par exemple https://example.com.",
    date: "Saisissez une date complète, avec le jour, le mois et l'année.",
    file: "Choisissez un fichier.",
    fileType: (types) => `Choisissez un fichier ${types}.`,
    fileSize: (size) => `Choisissez un fichier de ${size} au plus.`,
    fileEmpty: "Ce fichier est vide. Choisissez-en un autre.",
    fileRefused:
      "Nous ne pouvons pas accepter ce fichier. Il est peut-être endommagé, protégé par un mot de passe ou enregistré sous un mauvais type. Enregistrez une nouvelle copie ou choisissez un autre fichier.",
    fileLimited:
      "Nous ne pouvons pas recevoir d'autres fichiers pour le moment. Réessayez dans une heure, quand nous aurons supprimé ceux qui n'ont pas été envoyés.",
    fileForbidden:
      "Nous n'avons pas pu vérifier ce fichier. Autorisez les cookies pour ce site, puis réessayez.",
    fileUnsent:
      "Ce fichier n'a pas été envoyé. Vérifiez votre connexion internet et réessayez. Si le problème persiste, choisissez à nouveau le fichier.",
    fileExpired:
      "Nous n'avons plus ce fichier, car nous gardons les fichiers non envoyés pendant une heure seulement. Continuez pour le renvoyer, ou choisissez-en un autre.",
    other: "Vérifiez cette réponse.",
  },
  draft: "Aperçu du brouillon",
  draftHint: "Les visiteurs ne voient pas cette version tant qu'elle n'est pas publiée.",
  previewWithoutPhoto: "La photo ne peut pas s'afficher dans cet aperçu.",
  previewUsed: "Cet aperçu a expiré",
  previewUsedHint: "Chaque aperçu s'ouvre une seule fois. Ouvrez-en un nouveau depuis Studio.",
  noTitle: "Pas encore de titre",
  noDate: "Pas encore d'horaire",
  noMeetingPoint: "Pas encore de point de rendez-vous",
  noName: "Pas encore de nom",
};

export const messages: Record<Locale, Messages> = { en, fr };

/** Explains an error code from Forms. */
export function formatQuantity(value: number, locale: Locale) {
  return new Intl.NumberFormat(locale, { maximumSignificantDigits: 17 }).format(value);
}

export function describeProblem(code: string, question: Question, locale: Locale) {
  const t = messages[locale].answerProblems;
  const limit = (value: number | undefined) => formatQuantity(value ?? 0, locale);
  switch (code) {
    case "required":
      if (question.control === "checkbox") return t.requiredTick;
      if (question.control === "choice" || question.control === "multiChoice") {
        return t.requiredChoice;
      }
      return question.control === "file" ? t.file : t.required;
    case "min":
    case "max":
      return "min" in question || "max" in question ? t[code](limit(question[code])) : t.other;
    case "maxLength":
      return "maxLength" in question ? t.maxLength(limit(question.maxLength)) : t.other;
    case "integer":
    case "number":
    case "email":
    case "phone":
    case "url":
    case "date":
      return t[code];
    case "choice":
    case "multiChoice":
      return t.requiredChoice;
    case "fileType":
      return question.control === "file" ? t.fileType(describeTypes(question, locale)) : t.other;
    case "fileSize":
      return question.control === "file"
        ? t.fileSize(describeSize(question.maxBytes, locale))
        : t.other;
    case "fileEmpty":
    case "fileRefused":
    case "fileLimited":
    case "fileForbidden":
    case "fileUnsent":
    case "fileExpired":
      return t[code];
    default:
      return t.other;
  }
}
