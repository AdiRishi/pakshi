import { inLanguages } from "../../../i18n/words.ts";

const records = (count: number) =>
  `${count.toLocaleString("en")} ${count === 1 ? "record" : "records"}`;
const enregistrements = (count: number) =>
  `${count.toLocaleString("fr")} ${count < 2 ? "enregistrement" : "enregistrements"}`;

export const words = inLanguages({
  en: {
    names: (names: readonly string[]) => new Intl.ListFormat("en").format(names),
    choose: "Review a release…",
    another: "Another release…",
    which: "Which release do you want to review?",
    whichWhy:
      "An update of your website can change which records your team can open. An owner approves that before the update goes online.",
    number: "Release number",
    numberHint: "It's in the message that stopped the deployment.",
    show: "Show the changes",

    title: (release: number) => `Access to records in release ${release}`,
    facts: (prepared: string, live: number) =>
      `Prepared ${prepared}. Your website runs release ${live} now.`,
    ownOnly: "You can only review this with your own role",
    ownOnlyWhy: "Go back to your own Studio to see who gains or loses access.",
    failedNext:
      "Check the number. If somebody has deployed again since, the new try has its own number. The release that is online now has nothing to review.",

    waiting: "Needs approval",
    approved: "Approved",
    notNeeded: "No approval needed",
    approval: "Approval",
    affected: (count: number) =>
      count === 0
        ? "Nobody on the team gains or loses access."
        : `This affects ${count === 1 ? "1 person" : `${count} people`}.`,
    losing: (names: string) => `Some records will no longer open for ${names}.`,
    moving: (count: number) =>
      `${records(count)} ${count === 1 ? "changes" : "change"} place, so other people may open ${count === 1 ? "it" : "them"}.`,
    staysOffline: "Approving doesn't deploy anything. The release stays offline.",
    approve: "Approve this access",
    approveTitle: (release: number) => `Approve the access in release ${release}?`,
    approveNext:
      "It applies when somebody deploys the release. Until then, everybody keeps the access that they have.",
    done: (release: number) => `Access in release ${release} is approved`,
    notDeployed: "The release isn't online yet",
    deployNext:
      "Ask whoever deploys your website to try again. The new try can have another number, and your approval still counts for the same website.",
    validUntil:
      "If the website, the team, a role, an assignment or one of these records changes first, somebody has to review it again.",
    notNeededNext: "The release can go online without a decision from you.",
    checkAgain: "Check again",

    stale: "Nothing was approved",
    staleNext: "You see the access as it is now. Read it again before you approve.",

    changes: "What decides who sees a record",
    noChanges:
      "The same assignments decide as before. What changes is what a role can do with the records.",
    added: (directory: string) =>
      `From now on, somebody needs an assignment in ${directory}. Their role on the site no longer opens these records.`,
    addedNew: (directory: string) =>
      `These records are new in Studio. Somebody needs an assignment in ${directory} to open them.`,
    changedDirectory: (before: string, after: string) =>
      `Assignments in ${after} decide, and no longer those in ${before}.`,
    changedField: (directory: string) =>
      `Assignments in ${directory} still decide. Another field now says where each record belongs.`,
    removed: (directory: string) =>
      `Assignments in ${directory} no longer decide. Every record opens for whoever has the role on the site.`,
    retired: (directory: string) =>
      `The release doesn't have these records any more, so assignments in ${directory} no longer open them.`,
    total: "Records",
    moved: "Change place",
    missing: (directory: string) => `Without a place in ${directory}`,
    missingTitle: (count: number, collection: string) =>
      `${collection}: ${records(count)} without a place`,
    missingWhy: (directory: string) =>
      `The release can't go online until every record belongs to something in ${directory}. Complete them before you approve, because a changed record needs another review.`,

    people: "Who can do what",
    peopleWhy:
      "A button can still depend on the record, such as one that only shows while it's new.",
    loses: { access: "Loses access", rights: "Loses rights" },
    gains: { access: "Gains access", rights: "Gains rights" },
    same: "Same rights",
    of: (collection: string, person: string) => `${collection}, ${person}`,
    can: "What",
    now: "Now",
    next: (release: number) => `Release ${release}`,
    role: "Role",
    noRole: "None",
    onSite: "on the whole site",
    rights: { read: "See", edit: "Edit", publish: "Approve or send back" },
    yes: "Yes",
    no: "No",
    lost: "Lost",
    gained: "New",
    neither: (rights: string) => `Not allowed either way: ${rights}`,
    every: "All records",
    others: "All other records",
    all: (directory: string) => `All of ${directory}, also later ones`,
    in: (directory: string) => `in ${directory}`,
    regrouped: (directories: string) =>
      `A record can have a place in each of ${directories}, so more than one part here can be about it.`,
    moves: "The rights stay. Which records belong to each place changes.",
  },
  fr: {
    names: (names) => new Intl.ListFormat("fr").format(names),
    choose: "Examiner une version…",
    another: "Une autre version…",
    which: "Quelle version voulez-vous examiner ?",
    whichWhy:
      "Une mise à jour de votre site peut changer les enregistrements que votre équipe peut ouvrir. Un propriétaire l'approuve avant la mise en ligne.",
    number: "Numéro de la version",
    numberHint: "Il se trouve dans le message qui a arrêté le déploiement.",
    show: "Voir les changements",

    title: (release) => `Accès aux enregistrements dans la version ${release}`,
    facts: (prepared, live) =>
      `Préparée : ${prepared}. Votre site utilise la version ${live} en ce moment.`,
    ownOnly: "Vous ne pouvez examiner ceci qu'avec votre propre rôle",
    ownOnlyWhy: "Revenez à votre propre Studio pour voir qui gagne ou perd un accès.",
    failedNext:
      "Vérifiez le numéro. Si un autre déploiement a eu lieu depuis, il a son propre numéro. La version en ligne en ce moment n'a rien à examiner.",

    waiting: "À approuver",
    approved: "Approuvé",
    notNeeded: "Aucune approbation nécessaire",
    approval: "Approbation",
    affected: (count) =>
      count === 0
        ? "Personne dans l'équipe ne gagne ni ne perd un accès."
        : `Ceci concerne ${count === 1 ? "1 personne" : `${count} personnes`}.`,
    losing: (names) => `Certains enregistrements ne s'ouvriront plus pour ${names}.`,
    moving: (count) =>
      `${enregistrements(count)} ${count < 2 ? "change de place et peut" : "changent de place et peuvent"} s'ouvrir pour d'autres personnes.`,
    staysOffline: "Approuver ne déploie rien. La version reste hors ligne.",
    approve: "Approuver ces accès",
    approveTitle: (release) => `Approuver les accès de la version ${release} ?`,
    approveNext:
      "Ils s'appliquent quand quelqu'un déploie la version. D'ici là, chaque personne garde ses accès actuels.",
    done: (release) => `Les accès de la version ${release} sont approuvés`,
    notDeployed: "La version n'est pas encore en ligne",
    deployNext:
      "Demandez à la personne qui déploie votre site de réessayer. Le nouvel essai peut avoir un autre numéro, et votre approbation reste valable pour le même site.",
    validUntil:
      "Si le site, l'équipe, un rôle, une affectation ou l'un de ces enregistrements change avant, il faut un nouvel examen.",
    notNeededNext: "La version peut être mise en ligne sans décision de votre part.",
    checkAgain: "Vérifier à nouveau",

    stale: "Rien n'a été approuvé",
    staleNext: "Vous voyez les accès tels qu'ils sont maintenant. Relisez-les avant d'approuver.",

    changes: "Ce qui décide qui voit un enregistrement",
    noChanges:
      "Les mêmes affectations décident qu'avant. Ce qui change, c'est ce qu'un rôle peut faire avec les enregistrements.",
    added: (directory) =>
      `Il faudra désormais une affectation dans ${directory}. Le rôle sur le site n'ouvre plus ces enregistrements.`,
    addedNew: (directory) =>
      `Ces enregistrements sont nouveaux dans Studio. Il faut une affectation dans ${directory} pour les ouvrir.`,
    changedDirectory: (before, after) =>
      `Les affectations dans ${after} décident, et non plus celles dans ${before}.`,
    changedField: (directory) =>
      `Les affectations dans ${directory} décident toujours. Un autre champ indique maintenant la place de chaque enregistrement.`,
    removed: (directory) =>
      `Les affectations dans ${directory} ne décident plus. Chaque enregistrement s'ouvre selon le rôle sur le site.`,
    retired: (directory) =>
      `La version n'a plus ces enregistrements, donc les affectations dans ${directory} ne les ouvrent plus.`,
    total: "Enregistrements",
    moved: "Changent de place",
    missing: (directory) => `Sans place dans ${directory}`,
    missingTitle: (count, collection) => `${collection} : ${enregistrements(count)} sans place`,
    missingWhy: (directory) =>
      `La version ne peut pas être mise en ligne tant que chaque enregistrement n'a pas sa place dans ${directory}. Complétez-les avant d'approuver, car un enregistrement modifié demande un nouvel examen.`,

    people: "Qui peut faire quoi",
    peopleWhy:
      "Un bouton peut encore dépendre de l'enregistrement, par exemple s'il ne s'affiche que pour un nouveau.",
    loses: { access: "Perd un accès", rights: "Perd des droits" },
    gains: { access: "Gagne un accès", rights: "Gagne des droits" },
    same: "Mêmes droits",
    of: (collection, person) => `${collection}, ${person}`,
    can: "Quoi",
    now: "Maintenant",
    next: (release) => `Version ${release}`,
    role: "Rôle",
    noRole: "Aucun",
    onSite: "sur tout le site",
    rights: { read: "Voir", edit: "Modifier", publish: "Approuver ou renvoyer" },
    yes: "Oui",
    no: "Non",
    lost: "Perdu",
    gained: "Nouveau",
    neither: (rights) => `Non autorisé dans les deux cas : ${rights}`,
    every: "Tous les enregistrements",
    others: "Tous les autres enregistrements",
    all: (directory) => `Tout dans ${directory}, aussi les ajouts futurs`,
    in: (directory) => `dans ${directory}`,
    regrouped: (directories) =>
      `Un enregistrement peut avoir une place dans chacun : ${directories}. Plusieurs parties ici peuvent donc le concerner.`,
    moves: "Les droits restent. Les enregistrements de chaque place changent.",
  },
});
