import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    succession: "Accept Studio ownership",
    successor: (email: string) =>
      `This invitation is for ${email}. Owners can manage all staff and site data. After you accept, the organization owner must confirm the change.`,
    enroll: "Set up an authenticator to accept",
    accept: "Accept ownership",
    consent: "I agree to become a Studio owner.",
    accepted: "Invitation accepted",
    afterAcceptance:
      "Ask the organization owner to finish the change before the invitation expires. Then sign in again.",
    signIn: "Sign in",
    language: "Language",
    email: "Email",
    password: "Password",
    code: "Code",
    codeHint: "Enter six digits from your authenticator app or an unused recovery code.",
    lostPhone: "Lost your phone?",
    recover:
      "Use one recovery code to sign in. Then select your name and open Your account. Keep a second code to replace the app.",
    lastCode:
      "If you use your last code here, you'll need the app to turn off the phone code or get new codes. Neither email nor a password reset can replace a code. If you have no way to get a code, ask a Studio owner for help.",
    startAgain: "Start again",
    forgot: "I forgot my password",
    forgotTitle: "Forgot your password?",
    forgotWhy:
      "We'll send a link to your email address. If your site doesn't send emails, an owner can make you a link.",
    sendLink: "Send me a link",
    linkSent:
      "If this address belongs to somebody on the team, a link is on its way. It works once, for an hour.",
    back: "Back to signing in",
    toSignIn: "Go to the sign-in page",
    again: "Sign in again",
    againWhy: "You were signed out. What you wrote is still here.",
    linkOver: "This link doesn't work any more",
    linkOverWhy: "It was used already, or it's too old. Ask for a new one.",
    notLoaded: "This couldn't be loaded",
    welcome: "Welcome",
    noResetEmail:
      "This site can't email you a password reset link. Keep your password safe. Until another owner joins, nobody on the team can make a link for you.",
    yourRole: (role: string) => `You join as: ${role}.`,
    name: "Your name",
    choosePassword: "Choose a password",
    passwordHint: "Use at least 12 characters. A few words in a row work well.",
    getsEmails: "Send me emails from the site",
    getsEmailsHint: "For example when somebody fills in a form.",
    join: "Get started",
    newPassword: "Choose a new password",
    newPasswordWhy: "You'll be signed out everywhere else.",
    savePassword: "Save the password",
    yourCode: "Your code",
    passwordSaved: "Your new password is saved. Now sign in with a code.",
  },
  fr: {
    succession: "Accepter la propriété de Studio",
    successor: (email: string) =>
      `Cette invitation est destinée à ${email}. Les propriétaires peuvent gérer toute l’équipe et les données du site. Après votre acceptation, le propriétaire de l’organisation doit confirmer le changement.`,
    enroll: "Configurer une application pour accepter",
    accept: "Accepter la propriété",
    consent: "J’accepte de devenir propriétaire de Studio.",
    accepted: "Invitation acceptée",
    afterAcceptance:
      "Demandez au propriétaire de l’organisation de confirmer le changement avant l’expiration de l’invitation. Puis reconnectez-vous.",
    signIn: "Se connecter",
    language: "Langue",
    email: "Adresse e-mail",
    password: "Mot de passe",
    code: "Code",
    codeHint:
      "Saisissez les six chiffres de votre application d'authentification ou un code de secours inutilisé.",
    lostPhone: "Vous avez perdu votre téléphone ?",
    recover:
      "Utilisez un code de secours pour vous connecter. Sélectionnez ensuite votre nom, puis Votre compte. Gardez un deuxième code pour remplacer l'application.",
    lastCode:
      "Si vous utilisez votre dernier code ici, il vous faudra l'application pour désactiver le code par téléphone ou obtenir de nouveaux codes. Ni un e-mail ni un nouveau mot de passe ne remplacent un code. Sans application ni code, demandez de l'aide à un propriétaire du Studio.",
    startAgain: "Recommencer",
    forgot: "J'ai oublié mon mot de passe",
    forgotTitle: "Mot de passe oublié ?",
    forgotWhy:
      "Nous enverrons un lien à votre adresse e-mail. Si votre site n'envoie pas d'e-mails, un propriétaire peut vous créer un lien.",
    sendLink: "M'envoyer un lien",
    linkSent:
      "Si cette adresse est celle d'un membre de l'équipe, un lien est en route. Il fonctionne une seule fois, pendant une heure.",
    back: "Retour à la connexion",
    toSignIn: "Aller à la page de connexion",
    again: "Reconnectez-vous",
    againWhy: "Vous avez été déconnecté. Ce que vous avez écrit est toujours là.",
    linkOver: "Ce lien ne fonctionne plus",
    linkOverWhy: "Il a déjà servi, ou il est trop ancien. Demandez-en un nouveau.",
    notLoaded: "Impossible de charger cette page",
    welcome: "Bienvenue",
    noResetEmail:
      "Ce site ne peut pas vous envoyer de lien pour changer de mot de passe. Gardez votre mot de passe en lieu sûr. Seul un autre propriétaire pourra créer un lien pour vous.",
    yourRole: (role: string) => `Vous rejoignez l'équipe avec ce rôle : ${role}.`,
    name: "Votre nom",
    choosePassword: "Choisissez un mot de passe",
    passwordHint: "Au moins 12 caractères. Quelques mots à la suite conviennent bien.",
    getsEmails: "M'envoyer les e-mails du site",
    getsEmailsHint: "Par exemple quand quelqu'un remplit un formulaire.",
    join: "Commencer",
    newPassword: "Choisissez un nouveau mot de passe",
    newPasswordWhy: "Vous serez déconnecté partout ailleurs.",
    savePassword: "Enregistrer le mot de passe",
    yourCode: "Votre code",
    passwordSaved: "Votre nouveau mot de passe est enregistré. Connectez-vous avec un code.",
  },
});
