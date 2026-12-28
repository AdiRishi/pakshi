import { de, inLanguages } from "../../words";

const inWords = (names: readonly string[], language: "en" | "fr") =>
  new Intl.ListFormat(language).format(names);

export const words = inLanguages({
  en: {
    people: "People",
    teams: "Teams",
    present: "Can sign in",
    removed: "Removed",
    all: "All",
    invitedOnes: "Invited",
    invitedOnesEmpty: "Everybody who was invited has signed in",
    newOnes: "In no team",
    newOnesEmpty: "Everybody is in a team",
    outsiders: "From outside",
    outsidersEmpty: "Nobody from outside is here",
    nobody: "Nobody has this name or address",
    search: "Search by name or address",
    rules: (domains: readonly string[]) =>
      `Anybody with an address at ${new Intl.ListFormat("en", { type: "disjunction" }).format(domains)} can sign in. Others need an invitation.`,
    withGoogle:
      "With Google, it is the organization of their Google account that counts, not the address.",
    name: "Name",
    email: "Email",
    access: "Access",
    state: "State",
    notYet: "Not signed in yet",
    waits: "Waits for you",
    roles: {
      developer: "Developer",
      lead: "Lead",
      administrator: "Administrator",
      none: "No access yet",
    },
    roleIn: {
      developer: (team: string) => `Developer in ${team}`,
      lead: (team: string) => `Lead of ${team}`,
    },
    roleHints: {
      developer:
        "Deploys the team's sites, goes back to earlier releases and sets secrets. Whoever can deploy can also read all data of a site.",
      lead: "Does all that a developer does. Also makes, moves and deletes sites, changes domains and keys, and chooses who is in the team.",
      administrator:
        "Works on every site of every team. Also chooses who can sign in, and gives out versions of Pakshi.",
      none: "They can sign in, and see no site until somebody adds them to a team.",
    },
    may: {
      developer: "Deploys its sites, goes back to earlier releases and sets secrets.",
      lead: "Deploys its sites, and manages their domains and keys and who is in the team.",
      administrator:
        "Works on every site of every team, chooses who can sign in, and gives out versions of Pakshi.",
    },
    noTeam: "No team yet",
    outsider: "From outside",
    you: "you",
    activity: "Activity",
    actionsFor: (what: string) => `Actions for ${what}`,

    invite: "Invite somebody",
    inviteWhy: "They get an email that says how to sign in.",
    address: "Email address",
    team: "Team",
    roleThere: "Role",
    invited: "The invitation is on its way",
    send: "Invite",
    invitedBy: (by: string, when: string) => `Invited by ${by}, ${when}`,
    invitedAt: (when: string) => `Invited ${when}`,
    invitedWhy: (email: string) => `They sign in with a code that goes to ${email}.`,
    inviteAgain: "Send the invitation again",
    inviteAgainAsk: (email: string) => `Send the invitation to ${email} again?`,
    inviteAgainWhy: "It says how to sign in, and what they can do by now.",

    canReach: (sites: number) =>
      sites === 0
        ? "They have a role, and there is no site for it yet."
        : `They can deploy ${sites === 1 ? "1 site" : `${sites} sites`}, and so also read all data there.`,
    willReach: (sites: number) =>
      sites === 0
        ? "They have a role, and there is no site for it yet."
        : `Once they sign in, they can deploy ${sites === 1 ? "1 site" : `${sites} sites`}, and so also read all data there.`,
    canReachNothing: "They can sign in, and see no site until somebody adds them to a team.",
    everySite: "Every site",
    addTo: "Add to a team…",
    addToTitle: (who: string) => `Add ${who} to a team`,
    addToWhy: "They get an email about it, and can work on its sites at once.",
    andMore: (count: number) => `and ${count} more`,
    waysIn: "Computers and deploy keys",
    waysInWhy:
      "What works for them without this website. A computer never does more than their role allows.",
    keyOf: (site: string) => `Deploy key of ${site}`,
    lastUsed: (when: string) => `Used ${when}`,
    neverUsed: "Never used",

    removedFacts:
      "Whoever was removed can't sign in, also not with another address of their mailbox.",
    removedBy: (by: string, when: string) => `Removed by ${by}, ${when}`,
    isRemoved: "Removed",
    allDone: "Out of every Studio",
    allDoneWhy:
      "They are out of this website and every Studio. To let them in again, invite the same address.",
    underWay: "Not finished yet",
    stillOpen: "Still open",
    stillOpenWhy: "Still open, and tried again every few minutes:",
    open: {
      account: "Their account and their computers",
      deployment: "A deployment that they began",
      preview: (site: string) => `The preview of ${site}`,
      studio: (site: string) => `The Studio of ${site}, which didn't answer yet`,
      studioLater: (site: string) => `The Studio of ${site}, which is asked once the site is back`,
    },
    tryAgain: "Try again",
    triedAgain: "Everything was looked at once more",
    noneRemoved: "Nobody was removed",
    noneRemovedWhy:
      "To remove somebody, open their page under People. They then stand here, with what is still open.",
    ownerless: "Sites without an owner in Studio",
    ownerlessWhy:
      "Nobody can change their content. A lead can make somebody an owner on the page of the site.",

    remove: (organization: string) => `Remove from ${organization}`,
    removeAsk: (who: string, organization: string) => `Remove ${who} from ${organization}?`,
    removeFirst:
      "Close their mailbox and its aliases first, or they can come back with one of these.",
    removeWhy:
      "They are signed out at once. Within a minute, or as soon as a site answers, they are out of every Studio. A deployment of theirs that isn't online yet stops, and the previews of their teams end. Sites and releases stay.",
    removeDone: (who: string) => `${who} is removed`,
    ends: "This ends",
    endsNothing: "They have no team, no computer and no key.",
    computerOf: (computer: string) => `The computer ${computer}`,
    keyCalled: (key: string, site: string) => `The deploy key ${key} of ${site}`,
    makeAdministrator: "Make an administrator",
    makeAdministratorAsk: (who: string) => `Make ${who} an administrator?`,
    makeAdministratorWhy:
      "They can then work on every site, and invite and remove people, also you.",
    endAdministrator: "End the administrator role",
    endAdministratorAsk: (who: string) => `End the administrator role of ${who}?`,
    endAdministratorWhy: "They keep the roles in their teams, and see only the sites of these.",
    knows: "They may still know",
    knowsWhy: "Nobody can take these back. Renew these secrets, and look at who owns each Studio.",
    knowsNothing: "No secret, no copy of data and no link.",
    staying: "Still on the staff of a site",
    stayingWhy:
      "One of these can be the same person with another address. Look in Studio, and take out whom you don't know.",
    stays: {
      invited: (site: string) => `In ${site}, invited by them`,
      mailbox: (site: string) => `In ${site}, with the same mailbox`,
    },
    sameMailbox: "Others with the same mailbox",
    sameMailboxWhy: "A removal is about one person, so these keep their access.",
    removeAddress: "Remove an address",
    removeAddressWhy:
      "For somebody who isn't in the list, such as after they deleted their own account here. Nobody can sign in with the address any more, and it goes from the Studio of every site.",
    removedAddress: "The address is removed",

    newTeam: "New team",
    newTeamWhy: "Then add people to it, and make or move sites.",
    teamName: "Name",
    teamMade: "Make the team",
    teamsWhy: "Each site belongs to one team. Its people see only the sites of their teams.",
    youDevelop: "You are a developer.",
    youLead: (others: readonly string[]) =>
      others.length ? `You lead it, with ${inWords(others, "en")}.` : "You lead it.",
    ledBy: (names: readonly string[]) => `Led by ${inWords(names, "en")}.`,
    noLead: "Nobody leads it. The administrators look after it.",
    inNoTeam: "You aren't in a team yet",
    inNoTeamWhy: "Ask a lead or an administrator to add you. The page Sites names them.",
    members: (count: number) => (count === 1 ? "1 person" : `${count} people`),
    sites: (count: number) => (count === 1 ? "1 site" : `${count} sites`),
    allOfThem: (count: number) => (count === 1 ? "Show it in Sites" : `Show all ${count} in Sites`),
    noSites: "It has no site yet.",
    newSite: "Make one",
    offers: "Offered to this team",
    offeredBy: (by: string, team: string) => `${by} offers it. It is in ${team} until you decide.`,
    administratorsToo: "Administrators can work on the sites of every team too.",
    addToTeam: "Add somebody",
    addWhy:
      "They get an email about it, and can work on the team's sites at once. Only an administrator can invite somebody from outside.",
    addWhyAdministrator:
      "They get an email about it, and can work on the team's sites at once. This also works for an address from outside.",
    addWho: "Who",
    addOther: "Somebody else",
    added: "They get an email about it",
    add: "Add",

    makeRole: { lead: "Make a lead", developer: "Make a developer" },
    makeRoleAsk: {
      lead: (who: string, team: string) => `Make ${who} a lead of ${team}?`,
      developer: (who: string, team: string) => `Make ${who} a developer in ${team}?`,
    },
    makeRoleWhy: {
      lead: "They can then also make, move and delete its sites, change domains and keys, and choose who is in the team.",
      developer:
        "They can still deploy its sites. They can't change sites, domains, keys or people any more, and the deploy keys that they made stop working.",
    },
    takeOut: "Take out of the team",
    leave: "Leave the team",
    takeOutAsk: (who: string, team: string) => `Take ${who} out of ${team}?`,
    leaveAsk: (team: string) => `Leave ${team}?`,
    takeOutWhy:
      "They can't open its sites any more, the deploy keys that they made for them stop working, and the previews of the team end. They stay in the organization.",
    leaveWhy:
      "You can't open its sites any more, the deploy keys that you made for them stop working, and the previews of the team end.",
    rename: "Rename",
    renamed: "Saved",
    deleteTeam: "Delete the team",
    deleteTeamAsk: (team: string) => `Delete the team ${team}?`,
    deleteTeamWhy: "Its people stay in the organization, and in their other teams.",
    noMembers: "Nobody is in this team.",
  },
  fr: {
    people: "Personnes",
    teams: "Équipes",
    present: "Peuvent se connecter",
    removed: "Retirées",
    all: "Toutes",
    invitedOnes: "Invitées",
    invitedOnesEmpty: "Toutes les personnes invitées se sont connectées",
    newOnes: "Sans équipe",
    newOnesEmpty: "Tout le monde est dans une équipe",
    outsiders: "De l'extérieur",
    outsidersEmpty: "Personne de l'extérieur n'est ici",
    nobody: "Personne n'a ce nom ou cette adresse",
    search: "Chercher par nom ou adresse",
    rules: (domains) =>
      `Toute personne qui a une adresse chez ${new Intl.ListFormat("fr", { type: "disjunction" }).format(domains)} peut se connecter. Les autres ont besoin d'une invitation.`,
    withGoogle: "Avec Google, c'est l'organisation du compte Google qui compte, et non l'adresse.",
    name: "Nom",
    email: "E-mail",
    access: "Accès",
    state: "État",
    notYet: "Pas encore connectée",
    waits: "Vous attend",
    roles: {
      developer: "Développeur",
      lead: "Responsable",
      administrator: "Administrateur",
      none: "Pas encore d'accès",
    },
    roleIn: {
      developer: (team) => `Développeur dans ${team}`,
      lead: (team) => `Responsable ${de(team)}`,
    },
    roleHints: {
      developer:
        "Déploie les sites de l'équipe, revient à une version précédente et enregistre des secrets. Qui peut déployer peut aussi lire toutes les données d'un site.",
      lead: "Fait tout ce que fait un développeur. Crée, déplace et supprime aussi des sites, change les domaines et les clés, et choisit qui est dans l'équipe.",
      administrator:
        "Travaille sur tous les sites de toutes les équipes. Choisit aussi qui peut se connecter, et distribue les versions de Pakshi.",
      none: "La personne peut se connecter, et ne voit aucun site avant d'être ajoutée à une équipe.",
    },
    may: {
      developer: "Déploie ses sites, revient à une version précédente et enregistre des secrets.",
      lead: "Déploie ses sites, et gère leurs domaines, leurs clés et les membres de l'équipe.",
      administrator:
        "Travaille sur tous les sites de toutes les équipes, choisit qui peut se connecter, et distribue les versions de Pakshi.",
    },
    noTeam: "Pas encore d'équipe",
    outsider: "De l'extérieur",
    you: "vous",
    activity: "Activité",
    actionsFor: (what) => `Actions pour ${what}`,

    invite: "Inviter quelqu'un",
    inviteWhy: "La personne reçoit un e-mail qui dit comment se connecter.",
    address: "Adresse e-mail",
    team: "Équipe",
    roleThere: "Rôle",
    invited: "L'invitation est en route",
    send: "Inviter",
    invitedBy: (by, when) => `Invitée par ${by}, ${when}`,
    invitedAt: (when) => `Invitée ${when}`,
    invitedWhy: (email) => `La connexion se fait avec un code envoyé à ${email}.`,
    inviteAgain: "Renvoyer l'invitation",
    inviteAgainAsk: (email) => `Renvoyer l'invitation à ${email} ?`,
    inviteAgainWhy: "Elle dit comment se connecter, et ce que la personne peut faire maintenant.",

    canReach: (sites) =>
      sites === 0
        ? "La personne a un rôle, et il n'y a pas encore de site."
        : `La personne peut déployer ${sites === 1 ? "1 site" : `${sites} sites`}, et donc aussi en lire toutes les données.`,
    willReach: (sites) =>
      sites === 0
        ? "La personne a un rôle, et il n'y a pas encore de site."
        : `Une fois connectée, la personne peut déployer ${sites === 1 ? "1 site" : `${sites} sites`}, et donc aussi en lire toutes les données.`,
    canReachNothing:
      "La personne peut se connecter, et ne voit aucun site avant d'être ajoutée à une équipe.",
    everySite: "Tous les sites",
    addTo: "Ajouter à une équipe…",
    addToTitle: (who) => `Ajouter ${who} à une équipe`,
    addToWhy: "La personne reçoit un e-mail, et peut aussitôt travailler sur ses sites.",
    andMore: (count) => `et ${count} autres`,
    waysIn: "Ordinateurs et clés de déploiement",
    waysInWhy:
      "Ce qui fonctionne pour cette personne sans ce site web. Un ordinateur ne fait jamais plus que ce que le rôle permet.",
    keyOf: (site) => `Clé de déploiement de ${site}`,
    lastUsed: (when) => `Dernière utilisation : ${when}`,
    neverUsed: "Jamais utilisée",

    removedFacts:
      "Une personne retirée ne peut plus se connecter, même avec une autre adresse de sa boîte e-mail.",
    removedBy: (by, when) => `Retirée par ${by}, ${when}`,
    isRemoved: "Retirée",
    allDone: "Hors de tous les Studios",
    allDoneWhy:
      "La personne n'a plus accès à ce site web ni à aucun Studio. Pour la laisser revenir, invitez la même adresse.",
    underWay: "Pas encore terminé",
    stillOpen: "Pas encore fait",
    stillOpenWhy: "Pas encore fait, avec un nouvel essai toutes les quelques minutes :",
    open: {
      account: "Son compte et ses ordinateurs",
      deployment: "Un déploiement que la personne a commencé",
      preview: (site) => `L'aperçu de ${site}`,
      studio: (site) => `Le Studio de ${site}, qui n'a pas encore répondu`,
      studioLater: (site) =>
        `Le Studio de ${site}, qui sera interrogé quand le site sera de retour`,
    },
    tryAgain: "Réessayer",
    triedAgain: "Tout a été vérifié encore une fois",
    noneRemoved: "Personne n'a été retiré",
    noneRemovedWhy:
      "Pour retirer quelqu'un, ouvrez sa page sous Personnes. La personne est ensuite ici, avec ce qui n'est pas encore fait.",
    ownerless: "Sites sans propriétaire dans Studio",
    ownerlessWhy:
      "Personne ne peut changer leur contenu. Un responsable peut nommer un propriétaire sur la page du site.",

    remove: (organization) => `Retirer ${de(organization)}`,
    removeAsk: (who, organization) => `Retirer ${who} ${de(organization)} ?`,
    removeFirst:
      "Fermez d'abord sa boîte e-mail et ses alias, sinon la personne peut revenir avec l'un d'eux.",
    removeWhy:
      "La personne est aussitôt déconnectée. En moins d'une minute, ou dès qu'un site répond, elle n'a plus accès à aucun Studio. Un déploiement qu'elle a commencé et qui n'est pas en ligne s'arrête, et les aperçus de ses équipes prennent fin. Les sites et les versions restent.",
    removeDone: (who) => `${who} est retiré`,
    ends: "Ceci prend fin",
    endsNothing: "Aucune équipe, aucun ordinateur et aucune clé.",
    computerOf: (computer) => `L'ordinateur ${computer}`,
    keyCalled: (key, site) => `La clé de déploiement ${key} de ${site}`,
    makeAdministrator: "Nommer administrateur",
    makeAdministratorAsk: (who) => `Nommer ${who} administrateur ?`,
    makeAdministratorWhy:
      "Cette personne peut alors travailler sur tous les sites, et inviter et retirer des personnes, vous aussi.",
    endAdministrator: "Mettre fin au rôle d'administrateur",
    endAdministratorAsk: (who) => `Mettre fin au rôle d'administrateur ${de(who)} ?`,
    endAdministratorWhy:
      "La personne garde ses rôles dans ses équipes, et ne voit que les sites de celles-ci.",
    knows: "Peut encore être connu",
    knowsWhy:
      "Personne ne peut reprendre ceci. Renouvelez ces secrets, et regardez qui est propriétaire de chaque Studio.",
    knowsNothing: "Aucun secret, aucune copie de données et aucun lien.",
    staying: "Encore dans l'équipe d'un site",
    stayingWhy:
      "Ce peut être la même personne avec une autre adresse. Regardez dans Studio, et retirez qui vous ne connaissez pas.",
    stays: {
      invited: (site) => `Dans ${site}, invitée par cette personne`,
      mailbox: (site) => `Dans ${site}, avec la même boîte e-mail`,
    },
    sameMailbox: "D'autres avec la même boîte e-mail",
    sameMailboxWhy: "Un retrait ne concerne qu'une personne. Celles-ci gardent donc leur accès.",
    removeAddress: "Retirer une adresse",
    removeAddressWhy:
      "Pour quelqu'un qui n'est pas dans la liste, par exemple après avoir supprimé son propre compte ici. Personne ne peut plus se connecter avec cette adresse, et elle quitte le Studio de chaque site.",
    removedAddress: "L'adresse est retirée",

    newTeam: "Nouvelle équipe",
    newTeamWhy: "Ajoutez-y ensuite des personnes, et créez ou déplacez des sites.",
    teamName: "Nom",
    teamMade: "Créer l'équipe",
    teamsWhy:
      "Chaque site appartient à une équipe. On ne voit que les sites des équipes dont on fait partie.",
    youDevelop: "Vous y êtes développeur.",
    youLead: (others) =>
      others.length
        ? `Vous en êtes responsable, avec ${inWords(others, "fr")}.`
        : "Vous en êtes responsable.",
    ledBy: (names) =>
      `${names.length === 1 ? "Responsable" : "Responsables"} : ${inWords(names, "fr")}.`,
    noLead: "Sans responsable. Les administrateurs s'en occupent.",
    inNoTeam: "Vous n'êtes pas encore dans une équipe",
    inNoTeamWhy:
      "Demandez à un responsable ou à un administrateur de vous ajouter. La page Sites les nomme.",
    members: (count) => (count === 1 ? "1 personne" : `${count} personnes`),
    sites: (count) => (count === 1 ? "1 site" : `${count} sites`),
    allOfThem: (count) => (count === 1 ? "Le voir dans Sites" : `Voir les ${count} dans Sites`),
    noSites: "Pas encore de site.",
    newSite: "En créer un",
    offers: "Proposés à cette équipe",
    offeredBy: (by, team) => `${by} le propose. Il est dans ${team} jusqu'à votre décision.`,
    administratorsToo:
      "Les administrateurs peuvent aussi travailler sur les sites de chaque équipe.",
    addToTeam: "Ajouter quelqu'un",
    addWhy:
      "La personne reçoit un e-mail, et peut aussitôt travailler sur les sites de l'équipe. Seul un administrateur peut inviter quelqu'un de l'extérieur.",
    addWhyAdministrator:
      "La personne reçoit un e-mail, et peut aussitôt travailler sur les sites de l'équipe. Cela marche aussi pour une adresse de l'extérieur.",
    addWho: "Qui",
    addOther: "Quelqu'un d'autre",
    added: "La personne reçoit un e-mail",
    add: "Ajouter",

    makeRole: { lead: "Nommer responsable", developer: "Nommer développeur" },
    makeRoleAsk: {
      lead: (who, team) => `Nommer ${who} responsable ${de(team)} ?`,
      developer: (who, team) => `Nommer ${who} développeur dans ${team} ?`,
    },
    makeRoleWhy: {
      lead: "Cette personne peut alors aussi créer, déplacer et supprimer ses sites, changer les domaines et les clés, et choisir qui est dans l'équipe.",
      developer:
        "Cette personne peut encore déployer ses sites. Elle ne peut plus changer les sites, les domaines, les clés ni les membres, et les clés de déploiement qu'elle a créées ne fonctionnent plus.",
    },
    takeOut: "Sortir de l'équipe",
    leave: "Quitter l'équipe",
    takeOutAsk: (who, team) => `Sortir ${who} ${de(team)} ?`,
    leaveAsk: (team) => `Quitter ${team} ?`,
    takeOutWhy:
      "La personne ne peut plus ouvrir ses sites, les clés de déploiement qu'elle a créées pour eux ne fonctionnent plus, et les aperçus de l'équipe prennent fin. Elle reste dans l'organisation.",
    leaveWhy:
      "Vous ne pouvez plus ouvrir ses sites, les clés de déploiement que vous avez créées pour eux ne fonctionnent plus, et les aperçus de l'équipe prennent fin.",
    rename: "Renommer",
    renamed: "Enregistré",
    deleteTeam: "Supprimer l'équipe",
    deleteTeamAsk: (team) => `Supprimer l'équipe ${team} ?`,
    deleteTeamWhy: "Ses membres restent dans l'organisation, et dans leurs autres équipes.",
    noMembers: "Personne n'est dans cette équipe.",
  },
});
