import { inLanguages, useWords } from "../words";
import type { DeedKind, deedStates } from "./kinds";

type Say = (site: string, about: string) => string;

interface Words {
  readonly done: Record<DeedKind, Say>;
  /** For each that can still go wrong after somebody pressed the button. */
  readonly began: Partial<Record<DeedKind, Say>>;
  readonly failed: (line: string) => string;
}

const words = inLanguages<Words>({
  en: {
    done: {
      "site.made": (site) => `Made ${site}`,
      "site.deployed": (site) => `Deployed ${site}`,
      "site.went_back": (site, about) => `Rolled ${site} back to release ${about}`,
      "site.dropped": (site) => `Kept ${site} as it was, without the build that was refused`,
      "site.offline": (site, about) => `Took ${site} offline${about && `: ${about}`}`,
      "site.online": (site) => `Put ${site} online again`,
      "site.paused": (site, about) => `Paused deployments of ${site}${about && `: ${about}`}`,
      "site.resumed": (site) => `Allowed deployments of ${site} again`,
      "site.deleted": (site) => `Deleted ${site}`,
      "site.kept": (site) => `Brought ${site} back after it was deleted`,
      "site.moved": (site, about) => `Moved ${site} to the team ${about}`,
      "site.offered": (site, about) => `Offered ${site} to the team ${about}`,
      "site.offer_ended": (site) => `Took back the offer of ${site} to another team`,
      "site.offer_declined": (site, about) => `Declined ${site} for the team ${about}`,
      "preview.made": (site) => `Made a preview of ${site}`,
      "secret.set": (site, about) => `Set the secret ${about} of ${site}`,
      "secret.deleted": (site, about) => `Deleted the secret ${about} of ${site}`,
      "key.renewed": (site) => `Signed everybody out of ${site}, with another key`,
      "domain.connected": (site, about) => `Added the domain ${about} to ${site}`,
      "domain.removed": (site, about) => `Took the domain ${about} away from ${site}`,
      "domain.main": (site, about) => `Made ${about} the main address of ${site}`,
      "deploy_key.made": (site, about) => `Made the deploy key ${about} for ${site}`,
      "deploy_key.ended": (site, about) => `Ended the deploy key ${about} of ${site}`,
      "data.exported": (site) => `Copied all data of ${site}`,
      "data.restored": (site) => `Restored a backup into ${site}`,
      "data.rewound": (site) => `Took the records of ${site} back to an earlier time`,
      "data.imported": (site) => `Got a key with which to import into ${site}`,
      "studio.owner_link": (site, about) =>
        `Made a link with which ${about} becomes an owner in the Studio of ${site}`,
      "site.sign_in_link": (site, about) => `Made a link that signs in as ${about} on ${site}`,
      "computer.connected": (_, about) => `Connected the computer ${about}`,
      "person.invited": (_, about) => `Added ${about}`,
      "person.removed": (_, about) => `Removed ${about}`,
      "person.role": (_, about) => `Changed the role of ${about}`,
      "person.left_team": (_, about) => `Took ${about} out of a team`,
      "administrator.made": (_, about) => `Made ${about} an administrator`,
      "administrator.ended": (_, about) => `Ended the administrator role of ${about}`,
      "team.made": (_, about) => `Made the team ${about}`,
      "team.renamed": (_, about) => `Renamed a team to ${about}`,
      "team.deleted": (_, about) => `Deleted the team ${about}`,
      "pakshi.tried": (site, about) => `Tried version ${about} of Pakshi on ${site}`,
      "pakshi.given": (_, about) => `Gave version ${about} of Pakshi to all sites`,
      "limits.emails": (site, about) =>
        !site
          ? `Let each site send ${about} emails a day`
          : about
            ? `Let ${site} send ${about} emails a day`
            : `Gave ${site} the number of emails that all sites have`,
      "records.repaired": (site) =>
        site
          ? `Brought the record of ${site} in line with Cloudflare`
          : "Brought all records in line with Cloudflare",
    },
    began: {
      "site.deployed": (site) => `Began to deploy ${site}`,
      "site.went_back": (site, about) => `Began to roll ${site} back to release ${about}`,
      "preview.made": (site) => `Began to make a preview of ${site}`,
      "secret.set": (site, about) => `Began to set the secret ${about} of ${site}`,
      "secret.deleted": (site, about) => `Began to delete the secret ${about} of ${site}`,
      "key.renewed": (site) => `Began to give ${site} another key`,
      "domain.connected": (site, about) => `Began to add the domain ${about} to ${site}`,
      "domain.removed": (site, about) => `Began to take the domain ${about} away from ${site}`,
      "data.exported": (site) => `Began to copy all data of ${site}`,
      "data.restored": (site) => `Began to restore a backup into ${site}`,
      "data.rewound": (site) => `Began to take the records of ${site} back to an earlier time`,
      "data.imported": (site) => `Asked for a key with which to import into ${site}`,
      "studio.owner_link": (site, about) =>
        `Asked for a link with which ${about} becomes an owner in the Studio of ${site}`,
      "site.sign_in_link": (site, about) => `Asked for a link that signs in as ${about} on ${site}`,
    },
    failed: (line) => `${line}, and it wasn't finished`,
  },
  fr: {
    done: {
      "site.made": (site) => `A créé ${site}`,
      "site.deployed": (site) => `A déployé ${site}`,
      "site.went_back": (site, about) => `A ramené ${site} à la version ${about}`,
      "site.dropped": (site) => `A gardé ${site} comme il était, sans le build refusé`,
      "site.offline": (site, about) => `A mis ${site} hors ligne${about && ` : ${about}`}`,
      "site.online": (site) => `A remis ${site} en ligne`,
      "site.paused": (site, about) =>
        `A mis en pause les déploiements de ${site}${about && ` : ${about}`}`,
      "site.resumed": (site) => `A de nouveau autorisé les déploiements de ${site}`,
      "site.deleted": (site) => `A supprimé ${site}`,
      "site.kept": (site) => `A fait revenir ${site} après sa suppression`,
      "site.moved": (site, about) => `A donné ${site} à l'équipe ${about}`,
      "site.offered": (site, about) => `A proposé ${site} à l'équipe ${about}`,
      "site.offer_ended": (site) => `A retiré l'offre de ${site} à une autre équipe`,
      "site.offer_declined": (site, about) => `A refusé ${site} pour l'équipe ${about}`,
      "preview.made": (site) => `A créé un aperçu de ${site}`,
      "secret.set": (site, about) => `A enregistré le secret ${about} de ${site}`,
      "secret.deleted": (site, about) => `A supprimé le secret ${about} de ${site}`,
      "key.renewed": (site) => `A déconnecté tout le monde de ${site}, avec une autre clé`,
      "domain.connected": (site, about) => `A ajouté le domaine ${about} à ${site}`,
      "domain.removed": (site, about) => `A retiré le domaine ${about} de ${site}`,
      "domain.main": (site, about) => `A fait de ${about} l'adresse principale de ${site}`,
      "deploy_key.made": (site, about) => `A créé la clé de déploiement ${about} pour ${site}`,
      "deploy_key.ended": (site, about) => `A mis fin à la clé de déploiement ${about} de ${site}`,
      "data.exported": (site) => `A copié toutes les données de ${site}`,
      "data.restored": (site) => `A restauré une sauvegarde dans ${site}`,
      "data.rewound": (site) => `A ramené les données de ${site} à un moment passé`,
      "data.imported": (site) => `A reçu une clé pour importer dans ${site}`,
      "studio.owner_link": (site, about) =>
        `A créé un lien avec lequel ${about} devient propriétaire dans le Studio de ${site}`,
      "site.sign_in_link": (site, about) =>
        `A créé un lien pour se connecter comme ${about} sur ${site}`,
      "computer.connected": (_, about) => `A connecté l'ordinateur ${about}`,
      "person.invited": (_, about) => `A ajouté ${about}`,
      "person.removed": (_, about) => `A retiré ${about}`,
      "person.role": (_, about) => `A changé le rôle de ${about}`,
      "person.left_team": (_, about) => `A sorti ${about} d'une équipe`,
      "administrator.made": (_, about) => `A nommé ${about} administrateur`,
      "administrator.ended": (_, about) => `A mis fin au rôle d'administrateur de ${about}`,
      "team.made": (_, about) => `A créé l'équipe ${about}`,
      "team.renamed": (_, about) => `A renommé une équipe en ${about}`,
      "team.deleted": (_, about) => `A supprimé l'équipe ${about}`,
      "pakshi.tried": (site, about) => `A essayé la version ${about} de Pakshi sur ${site}`,
      "pakshi.given": (_, about) => `A donné la version ${about} de Pakshi à tous les sites`,
      "limits.emails": (site, about) =>
        !site
          ? `A permis à chaque site d'envoyer ${about} e-mails par jour`
          : about
            ? `A permis à ${site} d'envoyer ${about} e-mails par jour`
            : `A redonné à ${site} le nombre d'e-mails de tous les sites`,
      "records.repaired": (site) =>
        site
          ? `A mis la fiche de ${site} en accord avec Cloudflare`
          : "A mis toutes les fiches en accord avec Cloudflare",
    },
    began: {
      "site.deployed": (site) => `A commencé à déployer ${site}`,
      "site.went_back": (site, about) => `A commencé à ramener ${site} à la version ${about}`,
      "preview.made": (site) => `A commencé à créer un aperçu de ${site}`,
      "secret.set": (site, about) => `A commencé à enregistrer le secret ${about} de ${site}`,
      "secret.deleted": (site, about) => `A commencé à supprimer le secret ${about} de ${site}`,
      "key.renewed": (site) => `A commencé à donner une autre clé à ${site}`,
      "domain.connected": (site, about) => `A commencé à ajouter le domaine ${about} à ${site}`,
      "domain.removed": (site, about) => `A commencé à retirer le domaine ${about} de ${site}`,
      "data.exported": (site) => `A commencé à copier toutes les données de ${site}`,
      "data.restored": (site) => `A commencé à restaurer une sauvegarde dans ${site}`,
      "data.rewound": (site) => `A commencé à ramener les données de ${site} à un moment passé`,
      "data.imported": (site) => `A demandé une clé pour importer dans ${site}`,
      "studio.owner_link": (site, about) =>
        `A demandé un lien avec lequel ${about} devient propriétaire dans le Studio de ${site}`,
      "site.sign_in_link": (site, about) =>
        `A demandé un lien pour se connecter comme ${about} sur ${site}`,
    },
    failed: (line) => `${line}, sans aller jusqu'au bout`,
  },
});

interface Told {
  readonly what: DeedKind;
  readonly project: string | null;
  readonly about: string | null;
  readonly state: (typeof deedStates)[number];
}

/** A line of what was done. Who did it and when stand beside it. */
export function describeDeed({ what, project, about, state }: Told, say: Words = words.en) {
  const line = ((state !== "done" && say.began[what]) || say.done[what])(
    project ?? "",
    about ?? "",
  );
  return state === "failed" ? say.failed(line) : line;
}

/** The same in the language of the page. */
export function useDeeds() {
  const say = useWords(words);
  return (deed: Told) => describeDeed(deed, say);
}
