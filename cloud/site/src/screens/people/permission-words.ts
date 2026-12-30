import type { SitePermission } from "@repo/cloud-contract/site-permissions";

import { inLanguages } from "../../words";

type Tasks = {
  readonly [Permission in SitePermission]: { readonly label: string; readonly hint?: string };
};

export const tasks = inLanguages({
  en: {
    "site.read": {
      label: "See the site and its status",
      hint: "Required to open the site in the console and to run deploy, rollback, restore, rewind or secret set with the CLI.",
    },
    "activity.read": { label: "See activity", hint: "Who changed what on this site." },
    "failures.read": { label: "See problems", hint: "Errors from the site's code and Pakshi." },
    "source.read": { label: "Download the source code" },
    "previews.create": {
      label: "Create previews",
      hint: "Includes uploading the build and its source.",
    },
    "previews.read": {
      label: "See previews",
      hint: "Needed here to review previews in Studio, read test emails, end previews or publish them.",
    },
    "previews.review": { label: "Open a preview's Studio as an owner" },
    "previews.inbox": { label: "Read the test emails of previews" },
    "previews.end": { label: "End previews" },
    "releases.read": {
      label: "See releases",
      hint: "Needed here to choose a release to roll back to.",
    },
    "releases.deploy": {
      label: "Deploy to production",
      hint: "For npx pakshi deploy, also grant “See the site and its status”. Deployed code can read and change all data of the site.",
    },
    "releases.publish": {
      label: "Publish previews to production",
      hint: "To add secrets while publishing, a person also needs “Save and replace secrets”.",
    },
    "releases.rollback": {
      label: "Roll back to an earlier release",
      hint: "For npx pakshi rollback, also grant “See the site and its status”.",
    },
    "releases.discard": { label: "Discard a build that was refused" },
    "domains.read": { label: "See domains", hint: "Needed here to add, change or remove domains." },
    "domains.manage": { label: "Add, change and remove domains" },
    "secrets.read": {
      label: "See the names of secrets",
      hint: "Needed on the Secrets page to save, replace or delete secrets. Nobody can read a value again.",
    },
    "secrets.set": { label: "Save and replace secrets" },
    "secrets.delete": { label: "Delete secrets" },
    "deployKeys.manage": {
      label: "See, make and end deploy keys",
      hint: "Removing this permission ends the keys this person made for this site. If you remove another permission, their keys lose it too. Granting it again won't restore it on existing keys.",
    },
    "site.renewKey": {
      label: "Sign everybody out of the site",
      hint: "Visitors and staff then have to sign in again.",
    },
    "data.import": { label: "Import data" },
    "data.export": {
      label: "Copy all data",
      hint: "The copy contains personal details of visitors and staff.",
    },
    "data.restore": { label: "Restore a backup" },
    "data.rewind": {
      label: "Take the records back to an earlier time",
      hint: "Everything that was saved since then goes away. For npx pakshi rewind, also grant “See the site and its status”.",
    },
    "accounts.signInLink": {
      label: "Sign in to the site as any visitor",
      hint: "Makes a link that opens a visitor's account.",
    },
    "site.availability": {
      label: "Take the site offline and put it back online",
      hint: "Before the first release, this pauses and allows deployments.",
    },
    "site.delete": { label: "Delete the site and bring it back" },
  } satisfies Tasks,
  fr: {
    "site.read": {
      label: "Voir le site et son état",
      hint: "Nécessaire pour ouvrir le site dans la console et exécuter les commandes deploy, rollback, restore, rewind ou secret set.",
    },
    "activity.read": { label: "Voir l'activité", hint: "Qui a changé quoi sur ce site." },
    "failures.read": {
      label: "Voir les problèmes",
      hint: "Les erreurs du code du site et de Pakshi.",
    },
    "source.read": { label: "Télécharger le code source" },
    "previews.create": {
      label: "Créer des aperçus",
      hint: "Comprend l'envoi du build et de sa source.",
    },
    "previews.read": {
      label: "Voir les aperçus",
      hint: "Nécessaire ici pour examiner les aperçus dans Studio, lire les e-mails de test, fermer les aperçus ou les publier.",
    },
    "previews.review": { label: "Ouvrir le Studio d'un aperçu en tant que propriétaire" },
    "previews.inbox": { label: "Lire les e-mails de test des aperçus" },
    "previews.end": { label: "Mettre fin aux aperçus" },
    "releases.read": {
      label: "Voir les versions",
      hint: "Nécessaire ici pour choisir une version à rétablir.",
    },
    "releases.deploy": {
      label: "Déployer en production",
      hint: "Pour npx pakshi deploy, accordez aussi « Voir le site et son état ». Le code déployé peut lire et changer toutes les données du site.",
    },
    "releases.publish": {
      label: "Publier les aperçus en production",
      hint: "Pour ajouter des secrets en publiant, il faut aussi « Enregistrer et remplacer les secrets ».",
    },
    "releases.rollback": {
      label: "Revenir à une version précédente",
      hint: "Pour npx pakshi rollback, accordez aussi « Voir le site et son état ».",
    },
    "releases.discard": { label: "Écarter un build refusé" },
    "domains.read": {
      label: "Voir les domaines",
      hint: "Nécessaire ici pour ajouter, modifier ou retirer des domaines.",
    },
    "domains.manage": { label: "Ajouter, changer et retirer des domaines" },
    "secrets.read": {
      label: "Voir les noms des secrets",
      hint: "Nécessaire sur la page Secrets pour enregistrer, remplacer ou supprimer un secret. Personne ne peut relire une valeur.",
    },
    "secrets.set": { label: "Enregistrer et remplacer les secrets" },
    "secrets.delete": { label: "Supprimer les secrets" },
    "deployKeys.manage": {
      label: "Voir et créer des clés de déploiement, et y mettre fin",
      hint: "Retirer cette permission révoque les clés créées par cette personne pour ce site. Toute autre permission retirée est aussi retirée de ses clés. La lui rendre ne la rétablit pas sur les clés existantes.",
    },
    "site.renewKey": {
      label: "Déconnecter tout le monde du site",
      hint: "Les visiteurs et l'équipe doivent alors se reconnecter.",
    },
    "data.import": { label: "Importer des données" },
    "data.export": {
      label: "Copier toutes les données",
      hint: "La copie contient des données personnelles des visiteurs et de l'équipe.",
    },
    "data.restore": { label: "Restaurer une sauvegarde" },
    "data.rewind": {
      label: "Ramener les données à un moment passé",
      hint: "Tout ce qui a été enregistré depuis disparaît. Pour npx pakshi rewind, accordez aussi « Voir le site et son état ».",
    },
    "accounts.signInLink": {
      label: "Se connecter au site comme n'importe quel visiteur",
      hint: "Crée un lien qui ouvre le compte d'un visiteur.",
    },
    "site.availability": {
      label: "Mettre le site hors ligne et le remettre en ligne",
      hint: "Avant la première version, cela met en pause ou autorise les déploiements.",
    },
    "site.delete": { label: "Supprimer le site et le faire revenir" },
  },
});

const permissions = (count: number) => (count === 1 ? "1 permission" : `${count} permissions`);

export const words = inLanguages({
  en: {
    groups: {
      overview: "Overview",
      previews: "Previews",
      releases: "Releases",
      setup: "Domains, secrets and keys",
      data: "Data and visitor accounts",
      ending: "Pause or delete",
    },
    title: (site: string) => `Permissions for ${site}`,
    people: "People",
    peopleWhy:
      "Choose a person to see and change what they can do. Owners have only the permissions chosen here, like everybody else.",
    count: (count: number) => (count ? permissions(count) : "No permissions"),
    blocked: "Blocked",
    studio: "Studio is separate",
    studioWhy:
      "These permissions are for hosting the site in Pakshi Cloud, such as deploying it. They never give access to its Studio, where staff edit content and handle orders. An owner of that Studio manages its staff there.",
    hostingOnly:
      "For hosting in Pakshi Cloud only. None of these gives access to the site's Studio.",
    isBlocked: "This person's console account is blocked",
    isBlockedWhy:
      "They can't sign in or use these permissions. You can remove permissions, but not add any.",
    gone: "This person isn't in the organization any more",
    goneWhy: "Their permissions for its sites ended when they left.",
    save: "Save permissions",
    saving: (who: string, site: string) => `Saving the permissions of ${who} on ${site}.`,
    saved: "Permissions saved",
    change: (added: number, removed: number, who: string, site: string) => {
      const parts = [
        ...(added ? [`adds ${permissions(added)}`] : []),
        ...(removed ? [`removes ${permissions(removed)}`] : []),
      ];
      return `This ${parts.join(" and ")} for ${who} on ${site}.`;
    },
    notSaved: (task: string, why: string) => `Saving stopped at “${task}”. ${why}`,
    isOld: "This page couldn't be refreshed after the last change. Load it again.",
  },
  fr: {
    groups: {
      overview: "Résumé",
      previews: "Aperçus",
      releases: "Versions",
      setup: "Domaines, secrets et clés",
      data: "Données et comptes des visiteurs",
      ending: "Mettre en pause ou supprimer",
    },
    title: (site) => `Permissions pour ${site}`,
    people: "Personnes",
    peopleWhy:
      "Choisissez une personne pour voir et changer ce qu'elle peut faire. Les propriétaires n'ont que les permissions choisies ici, comme tout le monde.",
    count: (count) => (count ? permissions(count) : "Aucune permission"),
    blocked: "Bloquée",
    studio: "Studio est à part",
    studioWhy:
      "Ces permissions servent à héberger le site dans Pakshi Cloud, par exemple à le déployer. Elles ne donnent jamais accès à son Studio, où l'équipe modifie le contenu et traite les commandes. Un propriétaire de ce Studio y gère l'équipe.",
    hostingOnly:
      "Uniquement pour l'hébergement dans Pakshi Cloud. Aucune ne donne accès au Studio du site.",
    isBlocked: "Le compte de cette personne sur la console est bloqué",
    isBlockedWhy:
      "Elle ne peut ni se connecter ni utiliser ces permissions. Vous pouvez en retirer, mais pas en ajouter.",
    gone: "Cette personne n'est plus dans l'organisation",
    goneWhy: "Ses permissions sur les sites de l'organisation ont pris fin à son départ.",
    save: "Enregistrer les permissions",
    saving: (who, site) => `Enregistrement des permissions de ${who} sur ${site}.`,
    saved: "Permissions enregistrées",
    change: (added, removed, who, site) => {
      const parts = [
        ...(added ? [`ajoute ${permissions(added)}`] : []),
        ...(removed ? [`retire ${permissions(removed)}`] : []),
      ];
      return `Ceci ${parts.join(" et ")} pour ${who} sur ${site}.`;
    },
    notSaved: (task, why) => `L'enregistrement s'est arrêté à « ${task} ». ${why}`,
    isOld: "Cette page n'a pas pu être actualisée après le dernier changement. Rechargez-la.",
  },
});
