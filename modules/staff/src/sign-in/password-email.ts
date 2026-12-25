export const passwordEmail = (site: string, url: string) => ({
  en: {
    subject: `Choose a new password for ${site}`,
    text: `Somebody asked for a new password for your account at ${site}. If it was you, choose one here within an hour:\n\n${url}\n\nIf it wasn't you, you can ignore this email. Your password stays as it is.`,
  },
  fr: {
    subject: `Choisissez un nouveau mot de passe pour ${site}`,
    text: `Quelqu'un a demandé un nouveau mot de passe pour votre compte chez ${site}. Si c'était vous, choisissez-en un ici dans l'heure :\n\n${url}\n\nSi ce n'était pas vous, vous pouvez ignorer cet e-mail. Votre mot de passe ne change pas.`,
  },
});
