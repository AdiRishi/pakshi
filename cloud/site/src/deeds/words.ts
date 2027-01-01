import { organizationRoles, type OrganizationRole } from "@repo/cloud-contract/organization-roles";
import { currentOption } from "pakshi/react";

import { projectWords } from "../screens/usage/project-words";
import { inLanguages, useWords } from "../words";
import { type DeedKind, deeds, deedStates } from "./kinds";

interface More {
  readonly organization: string;
  readonly role: OrganizationRole | null;
  /** Somebody did it to themselves. */
  readonly isOwn: boolean;
}
type Say = (site: string, about: string, more: More) => string;

interface Words {
  readonly done: Record<DeedKind, Say>;
  /** For each that can still go wrong after somebody pressed the button. */
  readonly began: Partial<Record<DeedKind, Say>>;
  readonly failed: (line: string) => string;
}

const enRoles = { member: "a member", owner: "an owner" };
const frRoles = { member: "membre", owner: "propriétaire" };
const enPlace = ({ organization, role }: More) =>
  `${organization && ` to ${organization}`}${role ? ` as ${enRoles[role]}` : ""}`;
const frPlace = ({ organization, role }: More) =>
  `${organization && ` dans l'organisation ${organization}`}${role ? ` comme ${frRoles[role]}` : ""}`;

function projectResource(language: "en" | "fr", about: string) {
  const key = currentOption(
    ["sites", "organization", "previews", "sitePreviews", "previewHour", "deployHour"],
    about,
  );
  return key ? projectWords[language][key] : about;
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
      "site.moved": (site, about) => `Moved ${site} to the organization ${about}`,
      "site.offered": (site, about) => `Offered ${site} to the organization ${about}`,
      "site.offer_ended": (site) => `Took back the offer of ${site} to another organization`,
      "site.offer_declined": (site, about) => `Declined ${site} for the organization ${about}`,
      "preview.made": (site) => `Made a preview of ${site}`,
      "secret.set": (site, about) => `Set the secret ${about} of ${site}`,
      "secret.deleted": (site, about) => `Deleted the secret ${about} of ${site}`,
      "key.renewed": (site) => `Signed everybody out of ${site}, with another key`,
      "domain.connected": (site, about) => `Added the domain ${about} to ${site}`,
      "domain.removed": (site, about) => `Took the domain ${about} away from ${site}`,
      "domain.main": (site, about) => `Made ${about} the main address of ${site}`,
      "deploy_key.made": (site, about) => `Made the deploy key ${about} for ${site}`,
      "deploy_key.ended": (site, about) => `Ended the deploy key ${about} of ${site}`,
      "permission.granted": (site, about) => `Granted access to ${site} (${about})`,
      "permission.revoked": (site, about) => `Revoked access to ${site} (${about})`,
      "data.exported": (site) => `Got access to copy all data of ${site}`,
      "data.restored": (site) => `Restored a backup into ${site}`,
      "data.rewound": (site) => `Took the records of ${site} back to an earlier time`,
      "data.imported": (site) => `Got a key with which to import into ${site}`,
      "studio.nominated": (site, about) =>
        `Queued the first Studio owner invitation for ${about} on ${site}`,
      "studio.recovery": (site, about) => `Studio ownership review for ${site} (${about})`,
      "studio.pending": (site) => `Kept the pending Studio invitation on ${site}`,
      "studio.initialized": (site) => `Found Studio setup already complete on ${site}`,
      "site.sign_in_link": (site, about) => `Made a link that signs in as ${about} on ${site}`,
      "computer.connected": (_, about) => `Connected the computer ${about}`,
      "person.invited": (_, about, more) => `Invited ${about}${enPlace(more)}`,
      "person.joined": (_, __, { organization, role }) =>
        `Joined ${organization} as ${enRoles[role ?? "member"]}`,
      "person.declined": (_, __, more) => `Declined the invitation${enPlace(more)}`,
      "person.invitation_revoked": (_, about, more) =>
        `Revoked the invitation for ${about}${enPlace(more)}`,
      "person.removed": (_, about) => `Removed ${about}`,
      "person.role": (_, about, { organization, role }) =>
        `Made ${about} ${enRoles[role ?? "member"]} of ${organization}`,
      "person.left_organization": (_, about, { organization, isOwn }) =>
        isOwn ? `Left the organization ${organization}` : `Took ${about} out of ${organization}`,
      "administrator.made": (_, about) => `Made ${about} an administrator`,
      "administrator.ended": (_, about) => `Ended the administrator role of ${about}`,
      "organization.made": (_, __, { organization }) => `Made the organization ${organization}`,
      "organization.renamed": (_, __, { organization }) =>
        `Renamed an organization to ${organization}`,
      "organization.deleted": (_, __, { organization }) =>
        `Deleted the organization ${organization}`,
      "pakshi.tried": (site, about) => `Started a trial of Pakshi ${about} on ${site}`,
      "pakshi.given": (_, about) => `Started the rollout of Pakshi ${about} to all sites`,
      "limits.projects_near": (site, about, { organization }) =>
        [site || organization, projectResource("en", about), "at least 80% used"]
          .filter(Boolean)
          .join(" · "),
      "limits.projects_spent": (site, about, { organization }) =>
        [site || organization, projectResource("en", about), "limit reached"]
          .filter(Boolean)
          .join(" · "),
      "limits.projects_paused": (site, about, { organization }) =>
        [site || organization, projectResource("en", about), "paused"].filter(Boolean).join(" · "),
      "limits.audio_near": (site, _, { organization }) =>
        `Transcription reached 80% of the daily limit for ${site || organization || "the installation"}`,
      "limits.audio_spent": (site, _, { organization }) =>
        `Transcription reached the daily limit for ${site || organization || "the installation"}`,
      "limits.audio_paused": (site, _, { organization }) =>
        `Transcription paused for ${site || organization || "the installation"}`,
      "limits.storage_near": (site, about, { organization }) =>
        [site || organization, about, "at least 80% used"].filter(Boolean).join(" · "),
      "limits.storage_spent": (site, about, { organization }) =>
        [site || organization, about, "limit reached"].filter(Boolean).join(" · "),
      "limits.storage_paused": (site, about, { organization }) =>
        [site || organization, about, "paused"].filter(Boolean).join(" · "),
      "limits.mail_near": (site, about, { organization }) =>
        `Email reached 80% of the daily limit for ${site || organization || "the installation"} · ${about}`,
      "limits.workflows_near": (site, about, { organization }) =>
        `Workflow capacity reached 80% of the limit for ${site || organization || "the installation"} · ${about}`,
      "limits.mail_spent": (site, about, { organization }) =>
        `Email reached the daily limit for ${site || organization || "the installation"} · ${about}`,
      "limits.workflows_spent": (site, about, { organization }) =>
        `Workflow capacity reached the limit for ${site || organization || "the installation"} · ${about}`,
      "limits.mail_paused": (site, about, { organization }) =>
        `Email paused for ${site || organization || "the installation"} · ${about}`,
      "limits.workflows_paused": (site, about, { organization }) =>
        `Workflow capacity paused for ${site || organization || "the installation"} · ${about}`,
      "limits.search_near": (site, _, { organization }) =>
        `Remote search reached 80% of the monthly limit for ${site || organization || "the installation"}`,
      "limits.search_spent": (site, _, { organization }) =>
        `Remote search reached the monthly limit for ${site || organization || "the installation"}`,
      "limits.search_paused": (site, _, { organization }) =>
        `Remote search paused for ${site || organization || "the installation"}`,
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
      "records.applied": (site) => `Applied the record of ${site} to Cloudflare`,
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
      "data.exported": (site) => `Asked for access to copy all data of ${site}`,
      "data.restored": (site) => `Began to restore a backup into ${site}`,
      "data.rewound": (site) => `Began to take the records of ${site} back to an earlier time`,
      "data.imported": (site) => `Asked for a key with which to import into ${site}`,
      "studio.nominated": (site, about) =>
        `Requested a first Studio owner invitation for ${about} on ${site}`,
      "site.sign_in_link": (site, about) => `Asked for a link that signs in as ${about} on ${site}`,
      "records.repaired": () => "Began to bring all records in line with Cloudflare",
      "records.applied": (site) => `Began to apply the record of ${site} to Cloudflare`,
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
      "site.moved": (site, about) => `A donné ${site} à l'organisation ${about}`,
      "site.offered": (site, about) => `A proposé ${site} à l'organisation ${about}`,
      "site.offer_ended": (site) => `A retiré l'offre de ${site} à une autre organisation`,
      "site.offer_declined": (site, about) => `A refusé ${site} pour l'organisation ${about}`,
      "preview.made": (site) => `A créé un aperçu de ${site}`,
      "secret.set": (site, about) => `A enregistré le secret ${about} de ${site}`,
      "secret.deleted": (site, about) => `A supprimé le secret ${about} de ${site}`,
      "key.renewed": (site) => `A déconnecté tout le monde de ${site}, avec une autre clé`,
      "domain.connected": (site, about) => `A ajouté le domaine ${about} à ${site}`,
      "domain.removed": (site, about) => `A retiré le domaine ${about} de ${site}`,
      "domain.main": (site, about) => `A fait de ${about} l'adresse principale de ${site}`,
      "deploy_key.made": (site, about) => `A créé la clé de déploiement ${about} pour ${site}`,
      "deploy_key.ended": (site, about) => `A mis fin à la clé de déploiement ${about} de ${site}`,
      "permission.granted": (site, about) => `A accordé l'accès à ${site} (${about})`,
      "permission.revoked": (site, about) => `A retiré l'accès à ${site} (${about})`,
      "data.exported": (site) => `A reçu l'accès pour copier toutes les données de ${site}`,
      "data.restored": (site) => `A restauré une sauvegarde dans ${site}`,
      "data.rewound": (site) => `A ramené les données de ${site} à un moment passé`,
      "data.imported": (site) => `A reçu une clé pour importer dans ${site}`,
      "studio.nominated": (site, about) =>
        `A mis en file l'invitation de ${about} comme premier propriétaire de Studio sur ${site}`,
      "studio.recovery": (site, about) =>
        `Vérification du propriétaire de Studio pour ${site} (${about})`,
      "studio.pending": (site) => `A conservé l'invitation en attente dans Studio sur ${site}`,
      "studio.initialized": (site) =>
        `A constaté que la configuration de Studio était terminée sur ${site}`,
      "site.sign_in_link": (site, about) =>
        `A créé un lien pour se connecter comme ${about} sur ${site}`,
      "computer.connected": (_, about) => `A connecté l'ordinateur ${about}`,
      "person.invited": (_, about, more) => `A invité ${about}${frPlace(more)}`,
      "person.joined": (_, __, { organization, role }) =>
        `A rejoint ${organization} comme ${frRoles[role ?? "member"]}`,
      "person.declined": (_, __, more) => `A décliné l'invitation${frPlace(more)}`,
      "person.invitation_revoked": (_, about, more) =>
        `A annulé l'invitation de ${about}${frPlace(more)}`,
      "person.removed": (_, about) => `A retiré ${about}`,
      "person.role": (_, about, { organization, role }) =>
        `A nommé ${about} ${frRoles[role ?? "member"]} de l'organisation ${organization}`,
      "person.left_organization": (_, about, { organization, isOwn }) =>
        isOwn
          ? `A quitté l'organisation ${organization}`
          : `A sorti ${about} de l'organisation ${organization}`,
      "administrator.made": (_, about) => `A nommé ${about} administrateur`,
      "administrator.ended": (_, about) => `A mis fin au rôle d'administrateur de ${about}`,
      "organization.made": (_, __, { organization }) => `A créé l'organisation ${organization}`,
      "organization.renamed": (_, __, { organization }) =>
        `A renommé une organisation en ${organization}`,
      "organization.deleted": (_, __, { organization }) =>
        `A supprimé l'organisation ${organization}`,
      "pakshi.tried": (site, about) => `A lancé un essai de Pakshi ${about} sur ${site}`,
      "pakshi.given": (_, about) => `A lancé le déploiement de Pakshi ${about} sur tous les sites`,
      "limits.projects_near": (site, about, { organization }) =>
        [site || organization, projectResource("fr", about), "au moins 80 % utilisés"]
          .filter(Boolean)
          .join(" · "),
      "limits.projects_spent": (site, about, { organization }) =>
        [site || organization, projectResource("fr", about), "limite atteinte"]
          .filter(Boolean)
          .join(" · "),
      "limits.projects_paused": (site, about, { organization }) =>
        [site || organization, projectResource("fr", about), "suspension"]
          .filter(Boolean)
          .join(" · "),
      "limits.audio_near": (site, _, { organization }) =>
        `80 % du quota quotidien de transcription atteint pour ${site || organization || "l’installation"}`,
      "limits.audio_spent": (site, _, { organization }) =>
        `Quota quotidien de transcription atteint pour ${site || organization || "l’installation"}`,
      "limits.audio_paused": (site, _, { organization }) =>
        `Transcription suspendue pour ${site || organization || "l’installation"}`,
      "limits.storage_near": (site, about, { organization }) =>
        [
          site || organization,
          about === "Preview storage" ? "Stockage des aperçus" : "Stockage des fichiers",
          "au moins 80 % utilisés",
        ]
          .filter(Boolean)
          .join(" · "),
      "limits.storage_spent": (site, about, { organization }) =>
        [
          site || organization,
          about === "Preview storage" ? "Stockage des aperçus" : "Stockage des fichiers",
          "limite atteinte",
        ]
          .filter(Boolean)
          .join(" · "),
      "limits.storage_paused": (site, about, { organization }) =>
        [
          site || organization,
          about === "Preview storage" ? "Stockage des aperçus" : "Stockage des fichiers",
          "envois suspendus",
        ]
          .filter(Boolean)
          .join(" · "),
      "limits.mail_near": (site, about, { organization }) =>
        `80 % du quota quotidien d’e-mails atteint pour ${site || organization || "l’installation"} · ${about}`,
      "limits.workflows_near": (site, about, { organization }) =>
        `80 % du quota de workflows atteint pour ${site || organization || "l’installation"} · ${about}`,
      "limits.mail_spent": (site, about, { organization }) =>
        `Quota quotidien d’e-mails atteint pour ${site || organization || "l’installation"} · ${about}`,
      "limits.workflows_spent": (site, about, { organization }) =>
        `Quota de workflows atteint pour ${site || organization || "l’installation"} · ${about}`,
      "limits.mail_paused": (site, about, { organization }) =>
        `Envoi d’e-mails suspendu pour ${site || organization || "l’installation"} · ${about}`,
      "limits.workflows_paused": (site, about, { organization }) =>
        `Démarrage des workflows suspendu pour ${site || organization || "l’installation"} · ${about}`,
      "limits.search_near": (site, _, { organization }) =>
        `Recherche à distance à 80 % du quota mensuel pour ${site || organization || "l’installation"}`,
      "limits.search_spent": (site, _, { organization }) =>
        `Quota mensuel de recherche à distance épuisé pour ${site || organization || "l’installation"}`,
      "limits.search_paused": (site, _, { organization }) =>
        `Recherche à distance suspendue pour ${site || organization || "l’installation"}`,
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
      "records.applied": (site) => `A appliqué la fiche de ${site} à Cloudflare`,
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
      "data.exported": (site) => `A demandé l'accès pour copier toutes les données de ${site}`,
      "data.restored": (site) => `A commencé à restaurer une sauvegarde dans ${site}`,
      "data.rewound": (site) => `A commencé à ramener les données de ${site} à un moment passé`,
      "data.imported": (site) => `A demandé une clé pour importer dans ${site}`,
      "studio.nominated": (site, about) =>
        `A demandé une invitation pour ${about} comme premier propriétaire de Studio sur ${site}`,
      "site.sign_in_link": (site, about) =>
        `A demandé un lien pour se connecter comme ${about} sur ${site}`,
      "records.repaired": () => "A commencé à mettre toutes les fiches en accord avec Cloudflare",
      "records.applied": (site) => `A commencé à appliquer la fiche de ${site} à Cloudflare`,
    },
    failed: (line) => `${line}, sans aller jusqu'au bout`,
  },
});

interface Told {
  readonly what: string;
  readonly project: string | null;
  readonly about: string | null;
  readonly organizationName: string | null;
  readonly role: string | null;
  /** Address of who did it. */
  readonly by?: string;
  readonly state: string;
}

/** A line of what was done. Who did it and when stand beside it. */
function describeDeed(deed: Told, say: Words) {
  const { project, about, organizationName, by, state } = deed;
  const what = currentOption(deeds, deed.what);
  const role = currentOption(organizationRoles, deed.role);
  if (!what || !currentOption(deedStates, state) || (deed.role && !role))
    return [deed.what, project, about, organizationName, deed.role, state]
      .filter(Boolean)
      .join(" · ");
  const more = {
    organization: organizationName ?? "",
    role: role ?? null,
    isOwn: by !== undefined && by === about,
  };
  const line = ((state !== "done" && say.began[what]) || say.done[what])(
    project ?? "",
    about ?? "",
    more,
  );
  return state === "failed" ? say.failed(line) : line;
}

/** The same in the language of the page. */
export function useDeeds() {
  const say = useWords(words);
  return (deed: Told) => describeDeed(deed, say);
}
