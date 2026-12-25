/** For somebody whose session a stranger seems to have. */
export const guessedEmail = (site: string) => ({
  en: {
    subject: `Somebody is guessing your codes for ${site}`,
    text: `Somebody who is signed in to the Studio of ${site} as you has entered ten wrong codes. Codes for your account don't work for 15 minutes.\n\nIf this wasn't you, somebody else has your session. Change your password in Studio, under your settings. That signs out every other browser. Then tell an owner of the site.\n\nIf it was you, wait 15 minutes, and check that the clock of your phone is right.`,
  },
  fr: {
    subject: `Quelqu'un essaie de deviner vos codes pour ${site}`,
    text: `Quelqu'un qui est connecté au Studio de ${site} avec votre compte a entré dix codes faux. Les codes de votre compte ne marchent pas pendant 15 minutes.\n\nSi ce n'était pas vous, quelqu'un d'autre a votre session. Changez votre mot de passe dans Studio, dans vos réglages. Cela déconnecte tous les autres navigateurs. Prévenez ensuite un propriétaire du site.\n\nSi c'était vous, attendez 15 minutes, et vérifiez que l'horloge de votre téléphone est juste.`,
  },
});
