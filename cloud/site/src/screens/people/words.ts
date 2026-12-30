import { de, inLanguages } from "../../words";

const inWords = (names: readonly string[], language: "en" | "fr") =>
  new Intl.ListFormat(language).format(names);

export const words = inLanguages({
  en: {
    people: "People",
    organizations: "Organizations",
    present: "Can sign in",
    removed: "Removed",
    all: "All",
    invitedOnes: "Invited",
    invitedOnesEmpty: "Everyone who was invited has signed in",
    newOnes: "No organization",
    newOnesEmpty: "Everyone is in an organization",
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
      member: "Member",
      owner: "Owner",
      administrator: "Administrator",
      none: "No access yet",
    },
    roleIn: {
      member: (organization: string) => `Member of ${organization}`,
      owner: (organization: string) => `Owner of ${organization}`,
    },
    roleHints: {
      member:
        "Can deploy sites, roll back releases and set secrets. Code they deploy can read and change all data of a site.",
      owner:
        "Can do everything a member can. Can also create, move and delete sites, change domains and deploy keys, and manage the organization.",
      administrator:
        "Can work on every site of every organization, manage people and organizations, and manage Pakshi versions.",
      none: "Can sign in, but sees no sites until they accept an organization invitation.",
    },
    may: {
      member: "Can deploy, roll back releases and set secrets.",
      owner:
        "Can deploy, roll back releases and set secrets, and manage sites, domains, deploy keys and the organization.",
      administrator:
        "Can work on every site of every organization, manage people and organizations, and manage Pakshi versions.",
    },
    noOrganization: "No organization yet",
    outsider: "External",
    you: "you",
    activity: "Activity",
    actionsFor: (what: string) => `Actions for ${what}`,

    invite: "Invite somebody",
    inviteWhy:
      "They get sign-in instructions by email. They must accept an organization invitation in Sites before joining.",
    address: "Email address",
    organization: "Organization",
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
    canReachNothing:
      "They can sign in, but see no sites until they accept an organization invitation.",
    everySite: "All sites",
    addTo: "Invite to an organization…",
    addToTitle: (who: string) => `Invite ${who} to an organization`,
    addToWhy: "They can work on the organization's sites once they accept the invitation in Sites.",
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
      "They no longer have access to this console or any Studio. To let them back in, invite the same address with No access yet.",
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
    ownerlessWhy: "An organization owner can choose a Studio owner on the site's page.",

    remove: (consoleName: string) => `Remove from ${consoleName}`,
    removeAsk: (who: string, consoleName: string) => `Remove ${who} from ${consoleName}?`,
    removeFirst:
      "First close their mailbox and its aliases. Otherwise they can use one to come back.",
    removeWhy:
      "They are signed out immediately. They lose access to each Studio within a minute, or once the site responds. A deployment they started stops if it isn't live yet, and the previews of their organizations end. Sites and releases stay.",
    removeDone: (who: string) => `${who} is removed`,
    ends: "What ends",
    endsNothing: "They have no organization, computer or deploy key.",
    computerOf: (computer: string) => `Access from ${computer}`,
    keyCalled: (key: string, site: string) => `Deploy key ${key} for ${site}`,
    makeAdministrator: "Make an administrator",
    makeAdministratorAsk: (who: string) => `Make ${who} an administrator?`,
    makeAdministratorWhy:
      "They can then work on every site, and invite or remove anyone, including you.",
    endAdministrator: "Remove administrator role",
    endAdministratorAsk: (who: string) => `Remove the administrator role from ${who}?`,
    endAdministratorWhy:
      "They keep their organization roles and see only those organizations' sites.",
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

    newOrganization: "New organization",
    newOrganizationWhy:
      "You become the first owner. You can add other owners and members, and create or move sites.",
    organizationName: "Name",
    organizationMade: "Create organization",
    organizationsWhy:
      "Each site belongs to one organization. People see only their own organizations' sites. Administrators see all of them.",
    youAreMember: "You are a member of this organization.",
    youOwn: (others: readonly string[]) =>
      others.length
        ? `You own this organization with ${inWords(others, "en")}.`
        : "You own this organization.",
    ownedBy: (names: readonly string[]) => `Owned by ${inWords(names, "en")}.`,
    firstOrganization: "Create an organization for your first site",
    firstOrganizationWhy:
      "Choose New organization and enter a name. You can then add people and create sites.",
    toOrganizations: "Open Organizations",
    inNoOrganization: "You aren't in an organization yet",
    inNoOrganizationWhy: "Ask an owner or an administrator to invite you.",
    members: (count: number) => (count === 1 ? "1 person" : `${count} people`),
    sites: (count: number) => (count === 1 ? "1 site" : `${count} sites`),
    allOfThem: (count: number) => (count === 1 ? "View in Sites" : `View all ${count} in Sites`),
    noSites: "No sites yet.",
    newSite: "Create one",
    offers: "Offered to this organization",
    offeredBy: (by: string, organization: string) =>
      `${by} offers this site to your organization. It stays in ${organization} until you decide.`,
    administratorsToo: "Administrators can also work on this organization's sites.",
    invitations: "Organization invitations",
    invitation: (organization: string, role: string) => `Join ${organization} as ${role}`,
    invitationDetail: (by: string, when: string) =>
      `${by} invited you. This invitation expires ${when}.`,
    expires: (when: string) => `Expires ${when}`,
    accept: "Accept",
    decline: "Decline",
    resend: "Resend",
    revoke: "Revoke",
    addWhy:
      "They can work on the organization's sites once they accept the invitation in Sites. Only administrators can invite external people.",
    addWhyAdministrator:
      "They can work on the organization's sites once they accept the invitation in Sites. You can also add someone external.",
    addWho: "Who",
    addOther: "Somebody else",

    makeRole: { owner: "Make an owner", member: "Make a member" },
    makeRoleAsk: {
      owner: (who: string, organization: string) => `Make ${who} an owner of ${organization}?`,
      member: (who: string, organization: string) => `Make ${who} a member of ${organization}?`,
    },
    makeRoleWhy: {
      owner:
        "They can then also create, move and delete sites, change domains and deploy keys, and manage the organization.",
      member:
        "They can still deploy, but can't manage sites, domains, deploy keys or the organization any more. Deploy keys they created for this organization's sites stop working.",
    },
    takeOut: "Remove from organization",
    leave: "Leave organization",
    takeOutAsk: (who: string, organization: string) => `Remove ${who} from ${organization}?`,
    leaveAsk: (organization: string) => `Leave ${organization}?`,
    takeOutWhy:
      "They lose the access they have through this organization. Deploy keys they created for its sites stop working, and the organization's previews end. They keep their console account.",
    leaveWhy:
      "You lose the access you have through this organization. Deploy keys you created for its sites stop working, and the organization's previews end.",
    rename: "Rename",
    renamed: "Saved",
    deleteOrganization: "Delete organization",
    deleteOrganizationAsk: (organization: string) => `Delete the organization ${organization}?`,
    deleteOrganizationWhy:
      "Members keep their console accounts and stay in their other organizations.",
  },
  fr: {
    people: "Personnes",
    organizations: "Organisations",
    present: "Peuvent se connecter",
    removed: "Retirées",
    all: "Toutes",
    invitedOnes: "Invitées",
    invitedOnesEmpty: "Toutes les personnes invitées se sont connectées",
    newOnes: "Sans organisation",
    newOnesEmpty: "Tout le monde est dans une organisation",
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
      member: "Membre",
      owner: "Propriétaire",
      administrator: "Administrateur",
      none: "Pas encore d'accès",
    },
    roleIn: {
      member: (organization) => `Membre dans ${organization}`,
      owner: (organization) => `Propriétaire ${de(organization)}`,
    },
    roleHints: {
      member:
        "Peut déployer des sites, revenir à une version précédente et enregistrer des secrets. Le code déployé peut lire et changer toutes les données d'un site.",
      owner:
        "Peut faire tout ce que fait un membre. Peut aussi créer, déplacer et supprimer des sites, changer les domaines et les clés de déploiement, et gérer l'organisation.",
      administrator:
        "Peut travailler sur tous les sites de toutes les organisations, gérer les personnes et les organisations, et gérer les versions de Pakshi.",
      none: "Peut se connecter, mais ne voit aucun site avant d'accepter une invitation dans une organisation.",
    },
    may: {
      member: "Peut déployer, revenir à une version précédente et enregistrer des secrets.",
      owner:
        "Peut déployer, revenir à une version précédente et enregistrer des secrets, et gérer les sites, les domaines, les clés de déploiement et l'organisation.",
      administrator:
        "Peut travailler sur tous les sites de toutes les organisations, gérer les personnes et les organisations, et gérer les versions de Pakshi.",
    },
    noOrganization: "Pas encore d'organisation",
    outsider: "Externe",
    you: "vous",
    activity: "Activité",
    actionsFor: (what) => `Actions pour ${what}`,

    invite: "Inviter quelqu'un",
    inviteWhy:
      "La personne reçoit les instructions de connexion par e-mail. Pour rejoindre une organisation, elle doit accepter son invitation dans Sites.",
    address: "Adresse e-mail",
    organization: "Organisation",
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
      "La personne peut se connecter, mais ne voit aucun site avant d'accepter une invitation dans une organisation.",
    everySite: "Tous les sites",
    addTo: "Inviter dans une organisation…",
    addToTitle: (who) => `Inviter ${who} dans une organisation`,
    addToWhy:
      "La personne peut travailler sur les sites de l'organisation après avoir accepté l'invitation dans Sites.",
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
      "La personne n'a plus accès à cette console ni à aucun Studio. Pour la laisser revenir, invitez la même adresse sans rôle.",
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
    ownerlessWhy:
      "Un propriétaire de l'organisation peut choisir un propriétaire de Studio sur la page du site.",

    remove: (consoleName) => `Retirer ${de(consoleName)}`,
    removeAsk: (who, consoleName) => `Retirer ${who} ${de(consoleName)} ?`,
    removeFirst:
      "Fermez d'abord sa boîte e-mail et ses alias. Sinon, la personne peut revenir avec l'un d'eux.",
    removeWhy:
      "La personne est aussitôt déconnectée. Elle perd l'accès à chaque Studio en moins d'une minute, ou dès que le site répond. Un déploiement qu'elle a commencé s'arrête s'il n'est pas encore en ligne, et les aperçus de ses organisations prennent fin. Les sites et les versions restent.",
    removeDone: (who) => `${who} est retiré`,
    ends: "Ce qui prend fin",
    endsNothing: "Aucune organisation, aucun ordinateur et aucune clé.",
    computerOf: (computer) => `L'accès depuis ${computer}`,
    keyCalled: (key, site) => `La clé de déploiement ${key} pour ${site}`,
    makeAdministrator: "Nommer administrateur",
    makeAdministratorAsk: (who) => `Nommer ${who} administrateur ?`,
    makeAdministratorWhy:
      "Cette personne peut alors travailler sur tous les sites, et inviter ou retirer n'importe qui, vous aussi.",
    endAdministrator: "Retirer le rôle d'administrateur",
    endAdministratorAsk: (who) => `Retirer à ${who} le rôle d'administrateur ?`,
    endAdministratorWhy:
      "La personne garde ses rôles d'organisation et ne voit que les sites de ces organisations.",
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

    newOrganization: "Nouvelle organisation",
    newOrganizationWhy:
      "Vous devenez le premier propriétaire. Vous pouvez ajouter d'autres propriétaires et des membres, et créer ou déplacer des sites.",
    organizationName: "Nom",
    organizationMade: "Créer l'organisation",
    organizationsWhy:
      "Chaque site appartient à une organisation. On ne voit que les sites de ses organisations. Les administrateurs les voient tous.",
    youAreMember: "Vous êtes membre dans cette organisation.",
    youOwn: (others) =>
      others.length
        ? `Vous êtes propriétaire de cette organisation, avec ${inWords(others, "fr")}.`
        : "Vous êtes propriétaire de cette organisation.",
    ownedBy: (names) =>
      `${names.length === 1 ? "Propriétaire" : "Propriétaires"} : ${inWords(names, "fr")}.`,
    firstOrganization: "Créez une organisation pour votre premier site",
    firstOrganizationWhy:
      "Choisissez Nouvelle organisation et donnez-lui un nom. Vous pourrez ajouter des personnes et créer des sites sur la page de l'organisation.",
    toOrganizations: "Ouvrir les organisations",
    inNoOrganization: "Vous n'êtes pas encore dans une organisation",
    inNoOrganizationWhy: "Demandez à un propriétaire ou à un administrateur de vous inviter.",
    members: (count) => (count === 1 ? "1 personne" : `${count} personnes`),
    sites: (count) => (count === 1 ? "1 site" : `${count} sites`),
    allOfThem: (count) => (count === 1 ? "Le voir dans Sites" : `Voir les ${count} dans Sites`),
    noSites: "Pas encore de site.",
    newSite: "En créer un",
    offers: "Proposés à cette organisation",
    offeredBy: (by, organization) =>
      `${by} propose ce site à votre organisation. Il reste dans ${organization} jusqu'à votre décision.`,
    administratorsToo:
      "Les administrateurs peuvent aussi travailler sur les sites de cette organisation.",
    invitations: "Invitations à l'organisation",
    invitation: (organization, role) => `Rejoindre ${organization} comme ${role}`,
    invitationDetail: (by, when) => `${by} vous invite. L'invitation expire le ${when}.`,
    expires: (when) => `Expire le ${when}`,
    accept: "Accepter",
    decline: "Décliner",
    resend: "Renvoyer",
    revoke: "Annuler",
    addWhy:
      "La personne peut travailler sur les sites de l'organisation après avoir accepté l'invitation dans Sites. Seuls les administrateurs peuvent inviter des personnes externes.",
    addWhyAdministrator:
      "La personne peut travailler sur les sites de l'organisation après avoir accepté l'invitation dans Sites. Vous pouvez aussi ajouter une personne externe.",
    addWho: "Qui",
    addOther: "Quelqu'un d'autre",

    makeRole: { owner: "Nommer propriétaire", member: "Nommer membre" },
    makeRoleAsk: {
      owner: (who, organization) => `Nommer ${who} propriétaire ${de(organization)} ?`,
      member: (who, organization) => `Nommer ${who} membre dans ${organization} ?`,
    },
    makeRoleWhy: {
      owner:
        "Cette personne peut alors aussi créer, déplacer et supprimer des sites, changer les domaines et les clés de déploiement, et gérer l'organisation.",
      member:
        "Cette personne peut encore déployer, mais ne peut plus gérer les sites, les domaines, les clés de déploiement ni l'organisation. Les clés de déploiement qu'elle a créées pour les sites de cette organisation ne fonctionnent plus.",
    },
    takeOut: "Retirer de l'organisation",
    leave: "Quitter l'organisation",
    takeOutAsk: (who, organization) => `Retirer ${who} ${de(organization)} ?`,
    leaveAsk: (organization) => `Quitter ${organization} ?`,
    takeOutWhy:
      "La personne perd l'accès qu'elle a par cette organisation. Les clés de déploiement qu'elle a créées pour ses sites ne fonctionnent plus, et les aperçus de l'organisation prennent fin. Elle garde son compte sur la console.",
    leaveWhy:
      "Vous perdez l'accès que vous avez par cette organisation. Les clés de déploiement que vous avez créées pour ses sites ne fonctionnent plus, et les aperçus de l'organisation prennent fin.",
    rename: "Renommer",
    renamed: "Enregistré",
    deleteOrganization: "Supprimer l'organisation",
    deleteOrganizationAsk: (organization) => `Supprimer l'organisation ${organization} ?`,
    deleteOrganizationWhy:
      "Les membres gardent leur compte sur la console et restent dans leurs autres organisations.",
  },
});
