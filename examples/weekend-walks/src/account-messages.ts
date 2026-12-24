import type { Locale } from "./locale";
import { messages } from "./messages";

const en = {
  signInIntro: "Use a code we email you, or your password if you've set one.",
  signedOutIntro: "You've been signed out. Sign in again to carry on.",
  deletedIntro: "Your account is deleted. You can start a new one with the same address.",
  usePassword: "Use a password",
  useEmailedCode: "Use an emailed code",
  password: "Password",
  showPassword: "Show password",
  hidePassword: "Hide password",
  forgotPassword: "Forgot your password? Sign in with a code, then change it in your account.",
  startAgain: "Start again",
  factorHint: "Two-step sign-in is on for this account.",
  appCode: "Code from your authenticator app",
  backupCode: "Backup code",
  backupCodeHint: "Each backup code works once.",
  useBackupCode: "Use a backup code",
  useAppCode: "Use your authenticator app",

  security: "How you sign in",
  securityIntro: "You can always sign in with a code we email you. Everything here is optional.",
  loadingSecurity: "Loading your settings…",
  securityUnavailable: "We couldn't load your settings. Check your connection and try again.",
  cancel: "Cancel",

  passwordSet: "Set",
  passwordNotSet: "Not set",
  passwordOff: "Sign in with a password instead of waiting for an email.",
  passwordOn: "If you forget it, sign in with an emailed code and change it here.",
  createPassword: "Create password",
  changePassword: "Change password",
  checkIdentity: "Check it's you",
  checkEmailHint: "We'll email you a code before anything changes.",
  codeSent: "Code emailed",
  emailedCode: "Code from our email",
  currentPassword: "Current password",
  newPassword: "New password",
  newPasswordHint: "At least 12 characters. Several unrelated words work well.",
  choosePassword: "Choose a password",
  savePassword: "Save password",
  saving: "Saving…",
  passwordSaved: "Password saved. We signed you out on your other devices.",

  twoStep: "Two-step sign-in",
  twoStepIsOn: "On",
  twoStepIsOff: "Off",
  twoStepOff: "Add a second check when you sign in, using a code from an app on your phone.",
  twoStepOn: "We ask for a code from your authenticator app when you sign in.",
  newPhone: "Changing phones? Turn this off, then set it up on the new one.",
  setUp: "Set up",
  continue: "Continue",
  checking: "Checking…",
  setUpHint: "You'll need an authenticator app on your phone.",
  linkApp: "Link your authenticator app",
  linkAppHint: "Scan this with an authenticator app, or enter the key by hand.",
  enterKeyHint: "Enter this key in an authenticator app.",
  qrCode: "QR code for your authenticator app",
  setupKey: "Setup key",
  copyKey: "Copy key",
  turnOn: "Turn on",
  turningOn: "Turning on…",
  saveBackupCodes: "Save your backup codes",
  backupCodesHint:
    "Two-step sign-in is on. If you lose your phone, each of these codes gets you in once. Keep them somewhere safe, because we can't show them again.",
  newBackupCodesHint:
    "Your old codes have stopped working. Each of these works once. Keep them somewhere safe, because we can't show them again.",
  copyCodes: "Copy codes",
  downloadCodes: "Download codes",
  backupCodesFile: "Backup codes for Weekend Walks. Each code works once.",
  copied: "Copied",
  copyFailed: "Your browser blocked copying. Select the text and copy it instead.",
  savedCodes: "I've saved them",
  twoStepEnabled: "Two-step sign-in is on. We signed you out on your other devices.",

  newBackupCodes: "New backup codes",
  replaceCodesHint: "This replaces your current backup codes, including any you haven't used.",
  makeCodes: "Make new codes",
  makingCodes: "Making codes…",
  codesReplaced: "Your new backup codes are ready to use.",
  turnOff: "Turn off",
  turnOffHint:
    "You'll sign in without a code from your app, and your backup codes will stop working.",
  confirmTurnOff: "Turn off two-step sign-in",
  turningOff: "Turning off…",
  twoStepDisabled: "Two-step sign-in is off. We signed you out on your other devices.",

  deleteAccount: "Delete your account",
  deleteIntro: "This deletes your sign-in and your listening journals.",
  confirmDelete: "Delete your account for good",
  deleteWarning:
    "You lose every audio walk and pass you've paid for, with no automatic refund. A new account won't bring them back.",
  deleteKept:
    "We keep your orders for our accounts. A group walk you asked for stays on our calendar without your address.",
  deleteNow: "Delete for good",
  deleting: "Deleting…",

  problems: {
    ...messages.en.signInProblems,
    passwordMissing: "Enter your password.",
    passwordWrong: "That password is wrong. Try again.",
    stale: "Sign out, then sign in again. You can change this for ten minutes after you sign in.",
    passwordRefused: "That email and password don't match. Try again, or use an emailed code.",
    passwordUnchecked: "We couldn't sign you in. Check your connection and try again.",
    appCodeRefused: "That code didn't work. Wait for your app to show a new one, then enter it.",
    secondStepRefused:
      "That code didn't work. Wait for your app to show a new one, or start again if you've tried a few times.",
    backupCodeIncomplete: "Enter all 10 letters and digits of a backup code.",
    secondStepBackupRefused:
      "That backup code is wrong or already used. Try another one, or start again if you've tried a few times.",
    passwordLength: "Use between 12 and 128 characters.",
    changeUnconfirmed:
      "We didn't get a reply, so we can't tell whether that worked. Send a new code and try again.",
    twoStepUnconfirmed: "We didn't get a reply. Check your connection, then try again.",
  },
};

export type AccountMessages = typeof en;
export type ProblemMessage = keyof AccountMessages["problems"];

const fr: AccountMessages = {
  signInIntro: "Utilisez un code envoyé par e-mail, ou votre mot de passe si vous en avez un.",
  signedOutIntro: "Votre session est terminée. Reconnectez-vous pour continuer.",
  deletedIntro: "Votre compte est supprimé. Vous pouvez en créer un autre avec la même adresse.",
  usePassword: "Utiliser un mot de passe",
  useEmailedCode: "Utiliser un code reçu par e-mail",
  password: "Mot de passe",
  showPassword: "Afficher le mot de passe",
  hidePassword: "Masquer le mot de passe",
  forgotPassword:
    "Mot de passe oublié\u00a0? Connectez-vous avec un code, puis changez-le dans votre compte.",
  startAgain: "Recommencer",
  factorHint: "La validation en deux étapes est activée pour ce compte.",
  appCode: "Code de votre application d'authentification",
  backupCode: "Code de secours",
  backupCodeHint: "Chaque code de secours fonctionne une seule fois.",
  useBackupCode: "Utiliser un code de secours",
  useAppCode: "Utiliser votre application d'authentification",

  security: "Votre connexion",
  securityIntro:
    "Vous pouvez toujours vous connecter avec un code envoyé par e-mail. Le reste est facultatif.",
  loadingSecurity: "Chargement de vos réglages…",
  securityUnavailable:
    "Vos réglages n'ont pas pu être chargés. Vérifiez votre connexion internet et réessayez.",
  cancel: "Annuler",

  passwordSet: "Défini",
  passwordNotSet: "Non défini",
  passwordOff: "Connectez-vous avec un mot de passe, sans attendre d'e-mail.",
  passwordOn:
    "En cas d'oubli, connectez-vous avec un code reçu par e-mail et changez-le sur cette page.",
  createPassword: "Créer un mot de passe",
  changePassword: "Changer le mot de passe",
  checkIdentity: "Confirmez votre identité",
  checkEmailHint: "Nous envoyons un code à votre adresse avant toute modification.",
  codeSent: "Code envoyé par e-mail",
  emailedCode: "Code reçu par e-mail",
  currentPassword: "Mot de passe actuel",
  newPassword: "Nouveau mot de passe",
  newPasswordHint:
    "Au moins 12 caractères. Plusieurs mots sans rapport entre eux conviennent bien.",
  choosePassword: "Choisissez un mot de passe",
  savePassword: "Enregistrer le mot de passe",
  saving: "Enregistrement…",
  passwordSaved: "Mot de passe enregistré. Vos autres appareils ont été déconnectés.",

  twoStep: "Validation en deux étapes",
  twoStepIsOn: "Activée",
  twoStepIsOff: "Désactivée",
  twoStepOff:
    "Ajoutez une vérification à la connexion, avec un code affiché par une application sur votre téléphone.",
  twoStepOn: "Nous demandons un code de votre application d'authentification à la connexion.",
  newPhone:
    "Vous changez de téléphone\u00a0? Désactivez la validation, puis configurez-la sur le nouveau.",
  setUp: "Configurer",
  continue: "Continuer",
  checking: "Vérification…",
  setUpHint: "Il vous faut une application d'authentification sur votre téléphone.",
  linkApp: "Associez votre application d'authentification",
  linkAppHint: "Scannez ce code avec une application d'authentification, ou saisissez la clé.",
  enterKeyHint: "Saisissez cette clé dans une application d'authentification.",
  qrCode: "QR code pour votre application d'authentification",
  setupKey: "Clé de configuration",
  copyKey: "Copier la clé",
  turnOn: "Activer",
  turningOn: "Activation…",
  saveBackupCodes: "Conservez vos codes de secours",
  backupCodesHint:
    "La validation en deux étapes est activée. Si vous perdez votre téléphone, chacun de ces codes vous connecte une fois. Gardez-les en lieu sûr, car nous ne pourrons plus les afficher.",
  newBackupCodesHint:
    "Vos anciens codes ne fonctionnent plus. Chacun de ceux-ci fonctionne une fois. Gardez-les en lieu sûr, car nous ne pourrons plus les afficher.",
  copyCodes: "Copier les codes",
  downloadCodes: "Télécharger les codes",
  backupCodesFile: "Codes de secours pour Weekend Walks. Chaque code fonctionne une seule fois.",
  copied: "Copié",
  copyFailed: "Votre navigateur a bloqué la copie. Sélectionnez le texte et copiez-le.",
  savedCodes: "Je les ai conservés",
  twoStepEnabled:
    "La validation en deux étapes est activée. Vos autres appareils ont été déconnectés.",

  newBackupCodes: "Nouveaux codes de secours",
  replaceCodesHint:
    "Vos codes de secours actuels seront remplacés, même ceux que vous n'avez pas utilisés.",
  makeCodes: "Créer de nouveaux codes",
  makingCodes: "Création des codes…",
  codesReplaced: "Vos nouveaux codes de secours sont prêts.",
  turnOff: "Désactiver",
  turnOffHint:
    "Vous vous connecterez sans code de votre application, et vos codes de secours ne fonctionneront plus.",
  confirmTurnOff: "Désactiver la validation en deux étapes",
  turningOff: "Désactivation…",
  twoStepDisabled:
    "La validation en deux étapes est désactivée. Vos autres appareils ont été déconnectés.",

  deleteAccount: "Supprimer votre compte",
  deleteIntro: "Votre connexion et vos carnets d'écoute seront supprimés.",
  confirmDelete: "Supprimer définitivement votre compte",
  deleteWarning:
    "Vous perdez toutes les balades audio et tous les abonnements que vous avez payés, sans remboursement automatique. Un nouveau compte ne vous les rendra pas.",
  deleteKept:
    "Nous gardons vos commandes pour notre comptabilité. Une balade de groupe que vous avez demandée reste au calendrier, sans votre adresse.",
  deleteNow: "Supprimer définitivement",
  deleting: "Suppression…",

  problems: {
    ...messages.fr.signInProblems,
    passwordMissing: "Saisissez votre mot de passe.",
    passwordWrong: "Ce mot de passe est incorrect. Réessayez.",
    stale:
      "Déconnectez-vous, puis reconnectez-vous. Vous pourrez faire cette modification dans les dix minutes suivantes.",
    passwordRefused:
      "L'adresse et le mot de passe ne correspondent pas. Réessayez ou utilisez un code reçu par e-mail.",
    passwordUnchecked: "La connexion a échoué. Vérifiez votre connexion internet, puis réessayez.",
    appCodeRefused:
      "Ce code n'a pas fonctionné. Attendez que votre application en affiche un nouveau, puis saisissez-le.",
    secondStepRefused:
      "Ce code n'a pas fonctionné. Attendez que votre application en affiche un nouveau, ou recommencez après plusieurs essais.",
    backupCodeIncomplete: "Saisissez les 10 lettres et chiffres d'un code de secours.",
    secondStepBackupRefused:
      "Ce code de secours est incorrect ou déjà utilisé. Essayez-en un autre, ou recommencez après plusieurs essais.",
    passwordLength: "Utilisez entre 12 et 128 caractères.",
    changeUnconfirmed:
      "Nous n'avons pas reçu de réponse et ne savons pas si l'opération a abouti. Demandez un nouveau code et réessayez.",
    twoStepUnconfirmed:
      "Nous n'avons pas reçu de réponse. Vérifiez votre connexion internet, puis réessayez.",
  },
};

export const accountMessages: Record<Locale, AccountMessages> = { en, fr };
