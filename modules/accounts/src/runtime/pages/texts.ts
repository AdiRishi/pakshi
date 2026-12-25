import type { Texts } from "@repo/pages";

import { codeMinutes } from "../sign-in/attempt.ts";

const en = {
  signIn: "Sign in",
  signInLead: "We'll email you a code.",
  signInLeadNew: "We'll email you a code. If you're new here, it also makes your account.",
  email: "Email address",
  emailWrong: "Write an email address, such as asha@example.com.",
  emailCode: "Email me a code",
  linkLead: { before: "This link signs you in as ", after: "." },
  or: "or",
  google: "Continue with Google",
  googleFailed: "Signing in with Google didn't work. Try again, or use a code by email.",
  tooMany:
    "Too many codes were asked for. Wait 15 minutes and try again, or look for the last email we sent.",
  over: "That took too long, or the code was used already. Start again.",
  usedUp: "There were too many wrong codes. Ask for a new one.",
  notInvited: (email: string) =>
    `${email} has no account here. Only people who were invited can sign in, with the address that the invitation was for.`,
  codeTitle: "Enter your code",
  codeLead: {
    before: "We sent an email to ",
    after: `. The code in it works for ${codeMinutes} minutes.`,
  },
  code: "Code",
  codeHelp: "8 digits. If you can't find the email, look in your spam folder.",
  codeWrong: "This isn't the code from the last email we sent.",
  another: "Send a new code",
  otherAddress: "Use another address",
  detailsTitle: "One more step",
  detailsLead: "We need this to finish your account.",
  finish: "Finish",
  signOut: "Sign out",
  signOutLead: "You'll need a new code to come back.",
  stay: "Stay signed in",
  account: "Your account",
  signedInAs: "Signed in as ",
  details: "Details",
  name: "Name",
  nameTooLong: "Use 200 characters at most.",
  save: "Save",
  saved: "Your details are saved.",
  signingOut: "Signing out",
  everywhereWhy:
    "If you signed in on a phone or computer that you don't have any more, sign out everywhere.",
  everywhere: "Sign out everywhere",
  deleting: "Delete your account",
  deletingWhy: "This removes your details and everything that belongs to your account.",
  delete: "Delete account",
  deleteTitle: "Delete your account?",
  deleteWhy: (email: string) =>
    `This deletes the account of ${email} and everything that belongs to it, now and for good. Nobody can bring it back.`,
  deletePaid: "Your subscriptions stop too.",
  deleteYes: "Delete it for good",
  deleteNo: "Keep my account",
  deleteAgain: "Sign in again first",
  deleteAgainWhy:
    "You signed in a while ago. To be sure that it's you, sign in once more, and then you can delete your account.",
  goOn: "Go on",
};

const fr: typeof en = {
  signIn: "Se connecter",
  signInLead: "Nous vous enverrons un code par e-mail.",
  signInLeadNew:
    "Nous vous enverrons un code par e-mail. Si c'est votre première visite, il crée aussi votre compte.",
  email: "Adresse e-mail",
  emailWrong: "Écrivez une adresse e-mail, comme asha@example.com.",
  emailCode: "Recevoir un code",
  linkLead: { before: "Ce lien vous connecte en tant que ", after: "." },
  or: "ou",
  google: "Continuer avec Google",
  googleFailed:
    "La connexion avec Google n'a pas fonctionné. Réessayez, ou recevez un code par e-mail.",
  tooMany:
    "Trop de codes ont été demandés. Attendez 15 minutes et réessayez, ou cherchez le dernier e-mail envoyé.",
  over: "Le délai est passé, ou le code a déjà servi. Recommencez.",
  usedUp: "Il y a eu trop de codes erronés. Demandez-en un nouveau.",
  notInvited: (email) =>
    `${email} n'a pas de compte ici. La connexion est réservée aux personnes invitées, avec l'adresse de l'invitation.`,
  codeTitle: "Entrez votre code",
  codeLead: {
    before: "Nous avons envoyé un e-mail à ",
    after: `. Son code est valable ${codeMinutes} minutes.`,
  },
  code: "Code",
  codeHelp:
    "8 chiffres. Si vous ne trouvez pas l'e-mail, regardez dans vos courriers indésirables.",
  codeWrong: "Ce n'est pas le code du dernier e-mail envoyé.",
  another: "Envoyer un nouveau code",
  otherAddress: "Utiliser une autre adresse",
  detailsTitle: "Encore une étape",
  detailsLead: "Il nous faut ceci pour terminer votre compte.",
  finish: "Terminer",
  signOut: "Se déconnecter",
  signOutLead: "Il vous faudra un nouveau code pour revenir.",
  stay: "Annuler",
  account: "Votre compte",
  signedInAs: "Adresse du compte : ",
  details: "Coordonnées",
  name: "Nom",
  nameTooLong: "Utilisez 200 caractères au plus.",
  save: "Enregistrer",
  saved: "Vos coordonnées sont enregistrées.",
  signingOut: "Déconnexion",
  everywhereWhy:
    "Si vous avez ouvert votre compte sur un téléphone ou un ordinateur que vous n'avez plus, déconnectez-vous partout.",
  everywhere: "Se déconnecter partout",
  deleting: "Supprimer votre compte",
  deletingWhy: "Cela efface vos coordonnées et tout ce qui appartient à votre compte.",
  delete: "Supprimer le compte",
  deleteTitle: "Supprimer votre compte ?",
  deleteWhy: (email) =>
    `Cela supprime le compte de ${email} et tout ce qui lui appartient, maintenant et pour toujours. Personne ne pourra le récupérer.`,
  deletePaid: "Vos abonnements s'arrêtent aussi.",
  deleteYes: "Supprimer pour toujours",
  deleteNo: "Garder mon compte",
  deleteAgain: "Reconnectez-vous d'abord",
  deleteAgainWhy:
    "Votre connexion date un peu. Pour vérifier que c'est bien vous, connectez-vous encore une fois, puis vous pourrez supprimer votre compte.",
  goOn: "Continuer",
};

export const texts: Texts<typeof en> = { en, fr };
