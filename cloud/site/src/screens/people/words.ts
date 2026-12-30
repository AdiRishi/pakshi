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
    invitedOnesEmpty: "Everyone who was invited has signed in",
    newOnes: "No team",
    newOnesEmpty: "Everyone is in a team",
    outsiders: "External",
    outsidersEmpty: "There are no external people",
    nobody: "No one matches this name or address",
    search: "Search by name or address",
    rules: (domains: readonly string[]) =>
      `Anyone with an address at ${new Intl.ListFormat("en", { type: "disjunction" }).format(domains)} can sign in. Everyone else needs an invitation.`,
    withGoogle:
      "For Google sign-in, the organization of the Google account decides, not the address.",
    name: "Name",
    email: "Email",
    access: "Access",
    state: "State",
    notYet: "Not signed in yet",
    waits: "Waiting for you",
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
        "Can deploy sites, roll back releases and set secrets. Code they deploy can read and change all data of a site.",
      lead: "Can do everything a developer can. Can also create, move and delete sites, change domains and deploy keys, and manage the team.",
      administrator:
        "Can work on every site of every team, manage people and teams, and manage Pakshi versions.",
      none: "Can sign in, but sees no sites until someone adds them to a team.",
    },
    may: {
      developer: "Can deploy, roll back releases and set secrets.",
      lead: "Can deploy, roll back releases and set secrets, and manage sites, domains, deploy keys and the team.",
      administrator:
        "Can work on every site of every team, manage people and teams, and manage Pakshi versions.",
    },
    noTeam: "No team yet",
    outsider: "External",
    you: "you",
    activity: "Activity",
    actionsFor: (what: string) => `Actions for ${what}`,

    invite: "Invite somebody",
    inviteWhy: "They get an email that explains how to sign in.",
    address: "Email address",
    team: "Team",
    roleThere: "Role",
    invited: "The invitation is on its way",
    send: "Invite",
    invitedBy: (by: string, when: string) => `Invited by ${by}, ${when}`,
    invitedAt: (when: string) => `Invited ${when}`,
    invitedWhy: (email: string) => `They can sign in with a code sent to ${email}.`,
    inviteAgain: "Send the invitation again",
    inviteAgainAsk: (email: string) => `Send the invitation to ${email} again?`,
    inviteAgainWhy: "The email explains how to sign in and what they can do now.",

    canReach: (sites: number) =>
      sites === 0
        ? "They have a role, but there are no sites yet."
        : `They can deploy ${sites === 1 ? "1 site" : `${sites} sites`}. Code they deploy can read and change all data of a site.`,
    willReach: (sites: number) =>
      sites === 0
        ? "They have a role, but there are no sites yet."
        : `Once they sign in, they can deploy ${sites === 1 ? "1 site" : `${sites} sites`}. Code they deploy can read and change all data of a site.`,
    canReachNothing: "They can sign in, but see no sites until someone adds them to a team.",
    everySite: "All sites",
    addTo: "Add to a team…",
    addToTitle: (who: string) => `Add ${who} to a team`,
    addToWhy: "They get an email about it and can work on the team's sites right away.",
    andMore: (count: number) => `and ${count} more`,
    waysIn: "Computers and deploy keys",
    waysInWhy:
      "These work outside this console. A computer never has more access than the person has now.",
    keyOf: (site: string) => `Deploy key for ${site}`,
    lastUsed: (when: string) => `Last used ${when}`,
    neverUsed: "Never used",

    removedFacts: "People you remove can't sign in, even with another address of the same mailbox.",
    removedBy: (by: string, when: string) => `Removed by ${by}, ${when}`,
    isRemoved: "Removed",
    allDone: "Removed from every Studio",
    allDoneWhy:
      "They no longer have access to this console or any Studio. To let them back in, invite the same address.",
    underWay: "Removal in progress",
    stillOpen: "Still to do",
    stillOpenWhy: "Still to do. Pakshi tries again every few minutes:",
    open: {
      account: "Close their account and disconnect their computers",
      deployment: "Stop a deployment they started",
      preview: (site: string) => `End the preview of ${site}`,
      studio: (site: string) =>
        `Remove them from the Studio of ${site}, which hasn't responded yet`,
      studioLater: (site: string) =>
        `Remove them from the Studio of ${site}, once the site is back online`,
    },
    tryAgain: "Try again",
    triedAgain: "Pakshi checked the removal again",
    noneRemoved: "No one has been removed",
    noneRemovedWhy:
      "To remove someone, open their page under People. They then appear here, with anything that is still to do.",
    ownerless: "Sites without a Studio owner",
    ownerlessWhy: "A lead can choose an owner on the site's page.",

    remove: (consoleName: string) => `Remove from ${consoleName}`,
    removeAsk: (who: string, consoleName: string) => `Remove ${who} from ${consoleName}?`,
    removeFirst:
      "First close their mailbox and its aliases. Otherwise they can use one to come back.",
    removeWhy:
      "They are signed out immediately. They lose access to each Studio within a minute, or once the site responds. A deployment they started stops if it isn't live yet, and the previews of their teams end. Sites and releases stay.",
    removeDone: (who: string) => `${who} is removed`,
    ends: "What ends",
    endsNothing: "They have no team, computer or deploy key.",
    computerOf: (computer: string) => `Access from ${computer}`,
    keyCalled: (key: string, site: string) => `Deploy key ${key} for ${site}`,
    makeAdministrator: "Make an administrator",
    makeAdministratorAsk: (who: string) => `Make ${who} an administrator?`,
    makeAdministratorWhy:
      "They can then work on every site, and invite or remove anyone, including you.",
    endAdministrator: "Remove administrator role",
    endAdministratorAsk: (who: string) => `Remove the administrator role from ${who}?`,
    endAdministratorWhy: "They keep their team roles and see only those teams' sites.",
    knows: "What they may still know",
    knowsWhy:
      "You can't take these back. Replace any secrets listed here, and check who owns each Studio.",
    knowsNothing: "There is no record of secrets, data copies or links.",
    staying: "Still on a site's staff",
    stayingWhy:
      "This may be the same person with another address. Check in Studio, and remove anyone you don't recognize.",
    stays: {
      invited: (site: string) => `In ${site}, invited by them`,
      mailbox: (site: string) => `In ${site}, with the same mailbox`,
    },
    sameMailbox: "Others who use the same mailbox",
    sameMailboxWhy: "Removing one person leaves the access of these people unchanged.",
    removeAddress: "Remove an address",
    removeAddressWhy:
      "Use this for someone who isn't in the list, for example because they deleted their own account. No one can sign in with the address any more, and it is removed from the Studio of every site.",
    removedAddress: "The address is removed",

    newTeam: "New team",
    newTeamWhy: "You can then add people, and create or move sites.",
    teamName: "Name",
    teamMade: "Create team",
    teamsWhy:
      "Each site belongs to one team. People see only their own teams' sites. Administrators see all of them.",
    youDevelop: "You are a developer in this team.",
    youLead: (others: readonly string[]) =>
      others.length ? `You lead this team with ${inWords(others, "en")}.` : "You lead this team.",
    ledBy: (names: readonly string[]) => `Led by ${inWords(names, "en")}.`,
    noLead: "This team has no lead. Administrators manage it.",
    firstTeam: "Create a team for your first site",
    firstTeamWhy:
      "Choose New team, then give the team a name. You can add people and create sites on the team page.",
    toTeams: "Open Teams",
    inNoTeam: "You aren't in a team yet",
    inNoTeamWhy: "Ask a lead or an administrator to add you.",
    members: (count: number) => (count === 1 ? "1 person" : `${count} people`),
    sites: (count: number) => (count === 1 ? "1 site" : `${count} sites`),
    allOfThem: (count: number) => (count === 1 ? "View in Sites" : `View all ${count} in Sites`),
    noSites: "No sites yet.",
    newSite: "Create one",
    offers: "Offered to this team",
    offeredBy: (by: string, team: string) =>
      `${by} offers this site to your team. It stays in ${team} until you decide.`,
    administratorsToo: "Administrators can also work on this team's sites.",
    addToTeam: "Add somebody",
    addWhy:
      "They get an email about it and can work on the team's sites right away. Only administrators can invite external people.",
    addWhyAdministrator:
      "They get an email about it and can work on the team's sites right away. You can also add someone external.",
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
      lead: "They can then also create, move and delete sites, change domains and deploy keys, and manage the team.",
      developer:
        "They can still deploy, but can't manage sites, domains, deploy keys or the team any more. Deploy keys they created for this team's sites stop working.",
    },
    takeOut: "Remove from team",
    leave: "Leave team",
    takeOutAsk: (who: string, team: string) => `Remove ${who} from ${team}?`,
    leaveAsk: (team: string) => `Leave ${team}?`,
    takeOutWhy:
      "They lose the access they have through this team. Deploy keys they created for its sites stop working, and the team's previews end. They keep their console account.",
    leaveWhy:
      "You lose the access you have through this team. Deploy keys you created for its sites stop working, and the team's previews end.",
    rename: "Rename",
    renamed: "Saved",
    deleteTeam: "Delete team",
    deleteTeamAsk: (team: string) => `Delete the team ${team}?`,
    deleteTeamWhy: "Members keep their console accounts and stay in their other teams.",
    noMembers: "No one is in this team yet.",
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
    outsiders: "Externes",
    outsidersEmpty: "Il n'y a personne d'externe",
    nobody: "Aucune personne ne correspond à ce nom ou à cette adresse",
    search: "Chercher par nom ou adresse",
    rules: (domains) =>
      `Toute personne qui a une adresse chez ${new Intl.ListFormat("fr", { type: "disjunction" }).format(domains)} peut se connecter. Les autres ont besoin d'une invitation.`,
    withGoogle: "Avec Google, c'est l'organisation du compte Google qui décide, et non l'adresse.",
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
        "Peut déployer des sites, revenir à une version précédente et enregistrer des secrets. Le code déployé peut lire et changer toutes les données d'un site.",
      lead: "Peut faire tout ce que fait un développeur. Peut aussi créer, déplacer et supprimer des sites, changer les domaines et les clés de déploiement, et gérer l'équipe.",
      administrator:
        "Peut travailler sur tous les sites de toutes les équipes, gérer les personnes et les équipes, et gérer les versions de Pakshi.",
      none: "Peut se connecter, mais ne voit aucun site avant d'être ajouté à une équipe.",
    },
    may: {
      developer: "Peut déployer, revenir à une version précédente et enregistrer des secrets.",
      lead: "Peut déployer, revenir à une version précédente et enregistrer des secrets, et gérer les sites, les domaines, les clés de déploiement et l'équipe.",
      administrator:
        "Peut travailler sur tous les sites de toutes les équipes, gérer les personnes et les équipes, et gérer les versions de Pakshi.",
    },
    noTeam: "Pas encore d'équipe",
    outsider: "Externe",
    you: "vous",
    activity: "Activité",
    actionsFor: (what) => `Actions pour ${what}`,

    invite: "Inviter quelqu'un",
    inviteWhy: "La personne reçoit un e-mail qui explique comment se connecter.",
    address: "Adresse e-mail",
    team: "Équipe",
    roleThere: "Rôle",
    invited: "L'invitation est en route",
    send: "Inviter",
    invitedBy: (by, when) => `Invitée par ${by}, ${when}`,
    invitedAt: (when) => `Invitée ${when}`,
    invitedWhy: (email) => `La personne peut se connecter avec un code envoyé à ${email}.`,
    inviteAgain: "Renvoyer l'invitation",
    inviteAgainAsk: (email) => `Renvoyer l'invitation à ${email} ?`,
    inviteAgainWhy:
      "L'e-mail explique comment se connecter et ce que la personne peut faire maintenant.",

    canReach: (sites) =>
      sites === 0
        ? "La personne a un rôle, mais il n'y a pas encore de site."
        : `La personne peut déployer ${sites === 1 ? "1 site" : `${sites} sites`}. Le code qu'elle déploie peut lire et changer toutes les données d'un site.`,
    willReach: (sites) =>
      sites === 0
        ? "La personne a un rôle, mais il n'y a pas encore de site."
        : `Une fois connectée, la personne peut déployer ${sites === 1 ? "1 site" : `${sites} sites`}. Le code qu'elle déploie peut lire et changer toutes les données d'un site.`,
    canReachNothing:
      "La personne peut se connecter, mais ne voit aucun site avant d'être ajoutée à une équipe.",
    everySite: "Tous les sites",
    addTo: "Ajouter à une équipe…",
    addToTitle: (who) => `Ajouter ${who} à une équipe`,
    addToWhy: "La personne reçoit un e-mail et peut aussitôt travailler sur les sites de l'équipe.",
    andMore: (count) => `et ${count} autres`,
    waysIn: "Ordinateurs et clés de déploiement",
    waysInWhy:
      "Ceux-ci fonctionnent en dehors de cette console. Un ordinateur n'a jamais plus d'accès que la personne n'en a maintenant.",
    keyOf: (site) => `Clé de déploiement pour ${site}`,
    lastUsed: (when) => `Dernière utilisation : ${when}`,
    neverUsed: "Jamais utilisée",

    removedFacts:
      "Les personnes que vous retirez ne peuvent plus se connecter, même avec une autre adresse de la même boîte e-mail.",
    removedBy: (by, when) => `Retirée par ${by}, ${when}`,
    isRemoved: "Retirée",
    allDone: "Retirée de tous les Studios",
    allDoneWhy:
      "La personne n'a plus accès à cette console ni à aucun Studio. Pour la laisser revenir, invitez la même adresse.",
    underWay: "Retrait en cours",
    stillOpen: "Reste à faire",
    stillOpenWhy: "Reste à faire. Pakshi réessaie toutes les quelques minutes :",
    open: {
      account: "Fermer son compte et déconnecter ses ordinateurs",
      deployment: "Arrêter un déploiement que la personne a commencé",
      preview: (site) => `Mettre fin à l'aperçu de ${site}`,
      studio: (site) => `Retirer la personne du Studio de ${site}, qui n'a pas encore répondu`,
      studioLater: (site) =>
        `Retirer la personne du Studio de ${site}, quand le site sera de nouveau en ligne`,
    },
    tryAgain: "Réessayer",
    triedAgain: "Pakshi a vérifié le retrait encore une fois",
    noneRemoved: "Personne n'a été retiré",
    noneRemovedWhy:
      "Pour retirer quelqu'un, ouvrez sa page sous Personnes. La personne apparaît ensuite ici, avec ce qui reste à faire.",
    ownerless: "Sites sans propriétaire dans Studio",
    ownerlessWhy: "Un responsable peut choisir un propriétaire sur la page du site.",

    remove: (consoleName) => `Retirer ${de(consoleName)}`,
    removeAsk: (who, consoleName) => `Retirer ${who} ${de(consoleName)} ?`,
    removeFirst:
      "Fermez d'abord sa boîte e-mail et ses alias. Sinon, la personne peut revenir avec l'un d'eux.",
    removeWhy:
      "La personne est aussitôt déconnectée. Elle perd l'accès à chaque Studio en moins d'une minute, ou dès que le site répond. Un déploiement qu'elle a commencé s'arrête s'il n'est pas encore en ligne, et les aperçus de ses équipes prennent fin. Les sites et les versions restent.",
    removeDone: (who) => `${who} est retiré`,
    ends: "Ce qui prend fin",
    endsNothing: "Aucune équipe, aucun ordinateur et aucune clé.",
    computerOf: (computer) => `L'accès depuis ${computer}`,
    keyCalled: (key, site) => `La clé de déploiement ${key} pour ${site}`,
    makeAdministrator: "Nommer administrateur",
    makeAdministratorAsk: (who) => `Nommer ${who} administrateur ?`,
    makeAdministratorWhy:
      "Cette personne peut alors travailler sur tous les sites, et inviter ou retirer n'importe qui, vous aussi.",
    endAdministrator: "Retirer le rôle d'administrateur",
    endAdministratorAsk: (who) => `Retirer à ${who} le rôle d'administrateur ?`,
    endAdministratorWhy:
      "La personne garde ses rôles d'équipe et ne voit que les sites de ces équipes.",
    knows: "Ce que la personne peut encore connaître",
    knowsWhy:
      "Vous ne pouvez pas reprendre ceci. Remplacez les secrets de cette liste, et vérifiez qui est propriétaire de chaque Studio.",
    knowsNothing: "Aucun secret, aucune copie de données et aucun lien n'est noté.",
    staying: "Encore dans l'équipe d'un site",
    stayingWhy:
      "Ce peut être la même personne avec une autre adresse. Vérifiez dans Studio, et retirez les personnes que vous ne connaissez pas.",
    stays: {
      invited: (site) => `Dans ${site}, invitée par cette personne`,
      mailbox: (site) => `Dans ${site}, avec la même boîte e-mail`,
    },
    sameMailbox: "D'autres personnes avec la même boîte e-mail",
    sameMailboxWhy: "Retirer une personne ne change rien à l'accès de celles-ci.",
    removeAddress: "Retirer une adresse",
    removeAddressWhy:
      "Pour quelqu'un qui n'est pas dans la liste, par exemple parce qu'il a supprimé son propre compte. Personne ne peut plus se connecter avec cette adresse, et elle est retirée du Studio de chaque site.",
    removedAddress: "L'adresse est retirée",

    newTeam: "Nouvelle équipe",
    newTeamWhy: "Vous pouvez ensuite ajouter des personnes, et créer ou déplacer des sites.",
    teamName: "Nom",
    teamMade: "Créer l'équipe",
    teamsWhy:
      "Chaque site appartient à une équipe. On ne voit que les sites de ses équipes. Les administrateurs les voient tous.",
    youDevelop: "Vous êtes développeur dans cette équipe.",
    youLead: (others) =>
      others.length
        ? `Vous êtes responsable de cette équipe, avec ${inWords(others, "fr")}.`
        : "Vous êtes responsable de cette équipe.",
    ledBy: (names) =>
      `${names.length === 1 ? "Responsable" : "Responsables"} : ${inWords(names, "fr")}.`,
    noLead: "Cette équipe n'a pas de responsable. Les administrateurs la gèrent.",
    firstTeam: "Créez une équipe pour votre premier site",
    firstTeamWhy:
      "Choisissez Nouvelle équipe et donnez-lui un nom. Vous pourrez ajouter des personnes et créer des sites sur la page de l'équipe.",
    toTeams: "Ouvrir les équipes",
    inNoTeam: "Vous n'êtes pas encore dans une équipe",
    inNoTeamWhy: "Demandez à un responsable ou à un administrateur de vous ajouter.",
    members: (count) => (count === 1 ? "1 personne" : `${count} personnes`),
    sites: (count) => (count === 1 ? "1 site" : `${count} sites`),
    allOfThem: (count) => (count === 1 ? "Le voir dans Sites" : `Voir les ${count} dans Sites`),
    noSites: "Pas encore de site.",
    newSite: "En créer un",
    offers: "Proposés à cette équipe",
    offeredBy: (by, team) =>
      `${by} propose ce site à votre équipe. Il reste dans ${team} jusqu'à votre décision.`,
    administratorsToo:
      "Les administrateurs peuvent aussi travailler sur les sites de cette équipe.",
    addToTeam: "Ajouter quelqu'un",
    addWhy:
      "La personne reçoit un e-mail et peut aussitôt travailler sur les sites de l'équipe. Seuls les administrateurs peuvent inviter des personnes externes.",
    addWhyAdministrator:
      "La personne reçoit un e-mail et peut aussitôt travailler sur les sites de l'équipe. Vous pouvez aussi ajouter une personne externe.",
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
      lead: "Cette personne peut alors aussi créer, déplacer et supprimer des sites, changer les domaines et les clés de déploiement, et gérer l'équipe.",
      developer:
        "Cette personne peut encore déployer, mais ne peut plus gérer les sites, les domaines, les clés de déploiement ni l'équipe. Les clés de déploiement qu'elle a créées pour les sites de cette équipe ne fonctionnent plus.",
    },
    takeOut: "Retirer de l'équipe",
    leave: "Quitter l'équipe",
    takeOutAsk: (who, team) => `Retirer ${who} ${de(team)} ?`,
    leaveAsk: (team) => `Quitter ${team} ?`,
    takeOutWhy:
      "La personne perd l'accès qu'elle a par cette équipe. Les clés de déploiement qu'elle a créées pour ses sites ne fonctionnent plus, et les aperçus de l'équipe prennent fin. Elle garde son compte sur la console.",
    leaveWhy:
      "Vous perdez l'accès que vous avez par cette équipe. Les clés de déploiement que vous avez créées pour ses sites ne fonctionnent plus, et les aperçus de l'équipe prennent fin.",
    rename: "Renommer",
    renamed: "Enregistré",
    deleteTeam: "Supprimer l'équipe",
    deleteTeamAsk: (team) => `Supprimer l'équipe ${team} ?`,
    deleteTeamWhy:
      "Les membres gardent leur compte sur la console et restent dans leurs autres équipes.",
    noMembers: "Il n'y a encore personne dans cette équipe.",
  },
});
