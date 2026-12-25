import type { Words } from "@repo/module/runtime";

interface About {
  readonly inviter: string;
  /** The name of the site. */
  readonly site: string;
  readonly url: string;
}

export const invitationEmail = ({ inviter, site, url }: About) => ({
  en: {
    subject: `${inviter} invited you to ${site}`,
    text: `${inviter} invited you to work on the website of ${site}. Open this link to choose a password:\n\n${url}\n\nIt works once, for seven days. If you didn't expect this email, you can ignore it.`,
  },
  fr: {
    subject: `${inviter} vous invite chez ${site}`,
    text: `${inviter} vous invite à travailler sur le site de ${site}. Ouvrez ce lien pour choisir un mot de passe :\n\n${url}\n\nIl marche une seule fois, pendant sept jours. Si vous n'attendiez pas cet e-mail, vous pouvez l'ignorer.`,
  },
});

/** For the owners, when somebody at the command line makes a link for `email`. */
export function ownerLinkEmail(site: string, email: string, isMember: boolean) {
  const does: Words = isMember
    ? {
        en: `With this link, ${email} chooses a new password for Studio.`,
        fr: `Avec ce lien, ${email} choisit un nouveau mot de passe pour Studio.`,
      }
    : {
        en: `With this link, ${email} becomes an owner of ${site} in Studio.`,
        fr: `Avec ce lien, ${email} devient propriétaire de ${site} dans Studio.`,
      };
  return {
    en: {
      subject: `Somebody made a link into the Studio of ${site}`,
      text: `${does.en} It was made with \`pakshi owner\`, by somebody who can deploy the website.\n\nIf you didn't expect this, ask whoever looks after your website, and look under "Team" in Studio who is in it.`,
    },
    fr: {
      subject: `Quelqu'un a créé un lien vers le Studio de ${site}`,
      text: `${does.fr} Il a été créé avec \`pakshi owner\`, par quelqu'un qui peut mettre le site en ligne.\n\nSi vous ne vous y attendiez pas, demandez à la personne qui s'occupe de votre site, et regardez dans Studio, sous « Équipe », qui en fait partie.`,
    },
  };
}
