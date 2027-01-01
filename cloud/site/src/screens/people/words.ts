import { de, inLanguages } from "../../words";

const inWords = (names: readonly string[], language: "en" | "fr") =>
  new Intl.ListFormat(language).format(names);

const invitation = {
  en: "They join the organization when they accept in Sites. An owner can then grant permissions for each site.",
  fr: "La personne rejoint l'organisation en acceptant l'invitation dans Sites. Un propriétaire peut ensuite lui accorder des permissions pour chaque site.",
};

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
    publicRegistration:
      "Anyone can sign in and create an organization. People join an existing organization only when they accept an invitation.",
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
      member: "Needs separate permissions for each site, including permission to deploy.",
      owner:
        "Can manage the organization, create and transfer sites, and grant permissions for each site.",
      administrator: "Can manage people, organizations, installation settings and Pakshi versions.",
      none: "Can sign in without joining an organization.",
    },
    may: {
      member: "Can work on sites with the permissions an owner grants.",
      owner: "Can manage the organization, create and transfer sites, and grant site permissions.",
      administrator: "Can manage people, organizations, installation settings and Pakshi versions.",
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
      sites
        ? `They have permissions for ${sites === 1 ? "1 site" : `${sites} sites`}.`
        : "They have no site permissions.",
    addTo: "Invite to an organization…",
    addToTitle: (who: string) => `Invite ${who} to an organization`,
    addToWhy: invitation.en,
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
      "They no longer have access to this console or any Studio. To restore console access only, invite the same address with No access yet.",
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
    ownerless: "Sites with no Studio owner at the last check",
    ownerlessWhy:
      "Hosting permissions do not give access to Studio. If the last owner left, first setup stays closed.",
    lastStudioOwner: "A site could lose its last Studio owner",
    handover:
      "First setup won't reopen. For a planned departure, ask a Studio owner to invite or promote a successor on each affected site. Confirm the successor can sign in as an owner before removal. If it's urgent, remove access now.",

    remove: (consoleName: string) => `Remove from ${consoleName}`,
    removeAsk: (who: string, consoleName: string) => `Remove ${who} from ${consoleName}?`,
    removeFirst:
      "First close their mailbox and its aliases. Otherwise they can use one to come back.",
    removeWhy:
      "They are signed out immediately. They lose access to each Studio within a minute, or once the site responds. A deployment they started stops if it isn't live yet, and the previews of their organizations end. Previews can take longer to close if Cloudflare doesn't respond. Sites and releases stay.",
    removeDone: (who: string) => `${who} is removed`,
    ends: "What ends",
    endsNothing: "They have no organization, computer or deploy key.",
    computerOf: (computer: string) => `Access from ${computer}`,
    keyCalled: (key: string, site: string) => `Deploy key ${key} for ${site}`,
    makeAdministrator: "Make an administrator",
    makeAdministratorAsk: (who: string) => `Make ${who} an administrator?`,
    makeAdministratorWhy:
      "They can manage the installation and remove people from it, including you. Access to individual sites is separate.",
    endAdministrator: "Remove administrator role",
    endAdministratorAsk: (who: string) => `Remove the administrator role from ${who}?`,
    endAdministratorWhy: "They keep their organization roles and existing site permissions.",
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
      "Each site belongs to one organization. Its owners choose who can do what on each site.",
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
    permissionsApart:
      "A role covers the organization. Working on a site takes permissions that an owner chooses for each person.",
    sitePermissions: "Site permissions",
    sitePermissionsWhy:
      "Choose a site to see and change what each person can do with it, including you. First Studio owner is for a site whose Studio nobody has set up yet.",
    noneToOpen:
      "You have no permission to open a site here. Choose your own under Site permissions.",
    invitations: "Organization invitations",
    invitation: (organization: string, role: string) => `Join ${organization} as ${role}`,
    invitationDetail: (by: string, when: string) =>
      `${by} invited you. This invitation expires ${when}.`,
    expires: (when: string) => `Expires ${when}`,
    invitationStates: {
      ended:
        "This invitation can't be accepted any more. It expired, or whoever sent it no longer owns the organization. Resend it to invite them again.",
      moved:
        "This invitation can't be accepted any more, because this person changed their email address. Revoke it and invite the address that they use now.",
    },
    accept: "Accept",
    decline: "Decline",
    resend: "Resend",
    revoke: "Revoke",
    addWhy: `${invitation.en} Only administrators can invite external people.`,
    addWhyAdministrator: `${invitation.en} You can also add someone external.`,
    addWho: "Who",
    addOther: "Somebody else",

    makeRole: { owner: "Make an owner", member: "Make a member" },
    makeRoleAsk: {
      owner: (who: string, organization: string) => `Make ${who} an owner of ${organization}?`,
      member: (who: string, organization: string) => `Make ${who} a member of ${organization}?`,
    },
    makeRoleWhy: {
      owner:
        "They can manage the organization, create and transfer sites, and grant site permissions.",
      member: "They keep their site permissions and lose the ability to manage the organization.",
    },
    takeOut: "Remove from organization",
    leave: "Leave organization",
    takeOutAsk: (who: string, organization: string) => `Remove ${who} from ${organization}?`,
    leaveAsk: (organization: string) => `Leave ${organization}?`,
    takeOutWhy:
      "They lose the access they have through this organization. Deploy keys they created for its sites stop working, and the organization's previews end. Previews can take longer to close if Cloudflare doesn't respond. A backup, import or restore they are running can go on for up to 15 minutes. They keep their console account.",
    leaveWhy:
      "You lose the access you have through this organization. Deploy keys you created for its sites stop working, and the organization's previews end. Previews can take longer to close if Cloudflare doesn't respond. A backup, import or restore you are running can go on for up to 15 minutes.",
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
    publicRegistration:
      "Tout le monde peut se connecter et créer une organisation. Pour rejoindre une organisation existante, il faut accepter une invitation.",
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
      member: "A besoin de permissions pour chaque site, notamment pour déployer.",
      owner:
        "Peut gérer l'organisation, créer et transférer des sites et accorder des permissions pour chaque site.",
      administrator:
        "Peut gérer les personnes, les organisations, les paramètres de l'installation et les versions de Pakshi.",
      none: "Peut se connecter sans rejoindre d'organisation.",
    },
    may: {
      member: "Peut travailler sur les sites selon les permissions accordées par un propriétaire.",
      owner:
        "Peut gérer l'organisation, créer et transférer des sites et accorder des permissions pour chaque site.",
      administrator:
        "Peut gérer les personnes, les organisations, les paramètres de l'installation et les versions de Pakshi.",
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
      sites
        ? `Cette personne a des permissions pour ${sites === 1 ? "1 site" : `${sites} sites`}.`
        : "Cette personne n'a aucune permission sur les sites.",
    addTo: "Inviter dans une organisation…",
    addToTitle: (who) => `Inviter ${who} dans une organisation`,
    addToWhy: invitation.fr,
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
      "La personne n'a plus accès à cette console ni à aucun Studio. Pour lui redonner accès à la console uniquement, invitez la même adresse en choisissant « Pas encore d'accès ».",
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
    ownerless: "Sites sans propriétaire dans Studio lors de la dernière vérification",
    ownerlessWhy:
      "Les permissions d'hébergement ne donnent pas accès à Studio. Si le dernier propriétaire est parti, la configuration initiale reste close.",
    lastStudioOwner: "Un site risque de perdre son dernier propriétaire dans Studio",
    handover:
      "La configuration initiale ne rouvrira pas. Si le départ est prévu, demandez à un propriétaire de Studio d'inviter ou de promouvoir un successeur sur chaque site concerné. Avant le retrait, vérifiez que le successeur peut se connecter en tant que propriétaire. En cas d'urgence, retirez l'accès sans attendre.",

    remove: (consoleName) => `Retirer ${de(consoleName)}`,
    removeAsk: (who, consoleName) => `Retirer ${who} ${de(consoleName)} ?`,
    removeFirst:
      "Fermez d'abord sa boîte e-mail et ses alias. Sinon, la personne peut revenir avec l'un d'eux.",
    removeWhy:
      "La personne est aussitôt déconnectée. Elle perd l'accès à chaque Studio en moins d'une minute, ou dès que le site répond. Un déploiement qu'elle a commencé s'arrête s'il n'est pas encore en ligne, et les aperçus de ses organisations prennent fin. La fermeture des aperçus peut prendre plus de temps si Cloudflare ne répond pas. Les sites et les versions restent.",
    removeDone: (who) => `${who} est retiré`,
    ends: "Ce qui prend fin",
    endsNothing: "Aucune organisation, aucun ordinateur et aucune clé.",
    computerOf: (computer) => `L'accès depuis ${computer}`,
    keyCalled: (key, site) => `La clé de déploiement ${key} pour ${site}`,
    makeAdministrator: "Nommer administrateur",
    makeAdministratorAsk: (who) => `Nommer ${who} administrateur ?`,
    makeAdministratorWhy:
      "Cette personne pourra gérer l'installation et en exclure des personnes, y compris vous. L'accès à chaque site se gère séparément.",
    endAdministrator: "Retirer le rôle d'administrateur",
    endAdministratorAsk: (who) => `Retirer à ${who} le rôle d'administrateur ?`,
    endAdministratorWhy:
      "La personne conserve ses rôles dans les organisations et ses permissions sur les sites.",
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
      "Chaque site appartient à une organisation. Ses propriétaires choisissent qui peut faire quoi sur chaque site.",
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
    permissionsApart:
      "Un rôle concerne l'organisation. Pour travailler sur un site, il faut des permissions qu'un propriétaire choisit pour chaque personne.",
    sitePermissions: "Permissions par site",
    sitePermissionsWhy:
      "Choisissez un site pour voir et changer ce que chaque personne peut y faire, vous aussi. Premier propriétaire de Studio concerne un site dont personne n'a encore configuré le Studio.",
    noneToOpen:
      "Vous n'avez la permission d'ouvrir aucun site ici. Choisissez les vôtres sous Permissions par site.",
    invitations: "Invitations à l'organisation",
    invitation: (organization, role) => `Rejoindre ${organization} comme ${role}`,
    invitationDetail: (by, when) => `${by} vous invite. L'invitation expire le ${when}.`,
    expires: (when) => `Expire le ${when}`,
    invitationStates: {
      ended:
        "Cette invitation ne peut plus être acceptée. Elle a expiré, ou la personne qui l'a envoyée n'est plus propriétaire de l'organisation. Renvoyez-la pour inviter à nouveau.",
      moved:
        "Cette invitation ne peut plus être acceptée, car cette personne a changé d'adresse e-mail. Annulez-la et invitez l'adresse qu'elle utilise maintenant.",
    },
    accept: "Accepter",
    decline: "Décliner",
    resend: "Renvoyer",
    revoke: "Annuler",
    addWhy: `${invitation.fr} Seuls les administrateurs peuvent inviter des personnes externes.`,
    addWhyAdministrator: `${invitation.fr} Vous pouvez aussi ajouter une personne externe.`,
    addWho: "Qui",
    addOther: "Quelqu'un d'autre",

    makeRole: { owner: "Nommer propriétaire", member: "Nommer membre" },
    makeRoleAsk: {
      owner: (who, organization) => `Nommer ${who} propriétaire ${de(organization)} ?`,
      member: (who, organization) => `Nommer ${who} membre dans ${organization} ?`,
    },
    makeRoleWhy: {
      owner:
        "Cette personne peut gérer l'organisation, créer et transférer des sites et accorder des permissions pour chaque site.",
      member:
        "Cette personne garde ses permissions sur les sites et ne peut plus gérer l'organisation.",
    },
    takeOut: "Retirer de l'organisation",
    leave: "Quitter l'organisation",
    takeOutAsk: (who, organization) => `Retirer ${who} ${de(organization)} ?`,
    leaveAsk: (organization) => `Quitter ${organization} ?`,
    takeOutWhy:
      "La personne perd l'accès qu'elle a par cette organisation. Les clés de déploiement qu'elle a créées pour ses sites ne fonctionnent plus, et les aperçus de l'organisation prennent fin. La fermeture des aperçus peut prendre plus de temps si Cloudflare ne répond pas. Une sauvegarde, un import ou une restauration en cours peut continuer pendant 15 minutes au plus. Elle garde son compte sur la console.",
    leaveWhy:
      "Vous perdez l'accès que vous avez par cette organisation. Les clés de déploiement que vous avez créées pour ses sites ne fonctionnent plus, et les aperçus de l'organisation prennent fin. La fermeture des aperçus peut prendre plus de temps si Cloudflare ne répond pas. Une sauvegarde, un import ou une restauration en cours peut continuer pendant 15 minutes au plus.",
    rename: "Renommer",
    renamed: "Enregistré",
    deleteOrganization: "Supprimer l'organisation",
    deleteOrganizationAsk: (organization) => `Supprimer l'organisation ${organization} ?`,
    deleteOrganizationWhy:
      "Les membres gardent leur compte sur la console et restent dans leurs autres organisations.",
  },
});
