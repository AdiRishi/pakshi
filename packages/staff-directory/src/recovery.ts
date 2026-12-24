import * as Schema from "effect/Schema";

export const Locale = Schema.Literals(["en", "fr"]);

export interface Message {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

const texts = {
  en: {
    subject: "Reset your Studio password",
    text: (link: string) => `Someone asked for a new password for your Studio account.

Choose one here within 30 minutes. The link works once.
${link}

If it wasn't you, ignore this email. Your password stays the same.`,
  },
  fr: {
    subject: "Réinitialiser votre mot de passe Studio",
    text: (link: string) => `Quelqu'un a demandé un nouveau mot de passe pour votre compte Studio.

Choisissez-en un ici dans les 30 minutes. Le lien ne fonctionne qu'une fois.
${link}

Si ce n'était pas vous, ignorez cet e-mail. Votre mot de passe reste le même.`,
  },
};

export function resetMessage(
  locale: typeof Locale.Type,
  to: string,
  origin: string,
  token: string,
): Message {
  const { subject, text } = texts[locale];
  const link = `${origin}/studio/?access#reset=${encodeURIComponent(token)}`;
  return { to, subject, text: text(link) };
}
