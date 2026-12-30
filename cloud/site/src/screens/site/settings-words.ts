import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    domains: "Domains",
    domainsWhy:
      "Visitors reach the site at each of these. Emails and payments lead to the main one.",
    ownAddress: "Always leads here",
    alsoLeads: "Also leads here",
    notYetLeads: "Doesn't lead here yet",
    noDomainYet: "A domain comes after the first release",
    noDomainYetWhy: (host: string) =>
      `Before that, it would lead to nothing. The first release goes online at ${host}, and then you can add your own domain here.`,
    moreFor: (what: string) => `More for ${what}`,
    isMain: (domain: string) => `${domain} is the main address now`,
    addDomain: "Add a domain",
    domain: "Domain",
    domainHint: "Such as www.example.com. You need access to where it is managed.",
    domainAdded: "The domain is added",
    main: "Main address",
    states: {
      unproven: "The TXT record isn't there yet",
      waiting: "Waiting for its address or its certificate",
      ready: "Visitors reach the site",
    },
    records:
      "Set these records where the domain is managed. It can take half an hour until they show.",
    recordType: "Type",
    recordName: "Name",
    recordValue: "Value",
    copy: (what: string) => `Copy: ${what}`,
    lookAgain: "Check now",
    makeMain: "Make it the main address",
    removeDomain: "Remove the domain",
    removeDomainAsk: (domain: string) => `Remove ${domain}?`,
    removeDomainWhy: "Visitors don't reach the site there any more.",

    secrets: "Secrets",
    secretsWhy:
      "Keys and passwords for other services. Nobody can read a value again, not even you.",
    noSecrets: "None is saved yet",
    secretsNotRead: "The names couldn't be loaded. Load the page again.",
    newSecret: "Save a secret",
    replace: "Replace",
    secretName: "Name",
    secretNameHint: "In capitals, as in the code of the site, such as WEATHER_KEY.",
    secretValue: "Value",
    reader: "Who reads it",
    readers: {
      site: "The site's own code",
      runtime: "Pakshi, for payments, emails or signing in with Google",
    },
    secretSaved: "Saved",
    saveSecret: "Save",
    missing: "Missing",
    required: "Needed to publish",
    requiredWhy:
      "The last build can't go online without them. Once all of them are saved, it goes on by itself.",
    forPaying: "Needed for payments",
    forPayingWhy: "Nobody can pay until these are saved. Nobody has to deploy again.",
    payWith: (company: string) => `For payments with ${company}`,
    set: "Set",
    deleteSecret: "Delete",
    deleteSecretAsk: (name: string) => `Delete ${name}?`,
    deleteSecretWhy: "What needs it stops working. A deployment waits until it is there again.",

    keys: "Deploy keys",
    keysWhy:
      "For a service that deploys this site without a person, such as GitHub Actions. A key can deploy, make a preview, roll back and read the state, and nothing else.",
    noKeys: "No deploy key yet.",
    newKey: "Make a key",
    keyFor: "What it is for",
    keyForHint: "Such as GitHub Actions.",
    keyMade: "Copy the key now. Nobody can see it again.",
    keyStore: (address: string) =>
      `Store it in the service as the secret PAKSHI_DEPLOY_KEY. Set PAKSHI_CLOUD to ${address}.`,
    madeBy: (by: string) => `Made by ${by}`,
    usedAt: (when: string) => `Last used ${when}`,
    neverUsed: "Never used",
    keyEnded: "Ended",
    keyDead: "Doesn't work any more, because whoever made it isn't here now",
    endKey: "End",
    endKeyAsk: (name: string) => `End the key ${name}?`,
    endKeyWhy: "Whatever deploys with it can't do that from now on.",

    emails: "Emails",
    emailsWhy: (notices: string, letters: string) =>
      `This site may send ${notices} receipts and other notices in a day, and ${letters} letters. What is above that waits until there is room. Sign-in codes don't count toward these limits and still go out when you reach them.`,
    changeEmails: "Change the number",
    notices: "Receipts and other notices in a day",
    noticesHint: (forAll: string) =>
      `Leave this empty for the number that all sites have, which is ${forAll}. It can take a minute until it counts.`,
    emailsSaved: "Saved",

    data: "Records",
    dataWhy:
      "These bring back what people entered, such as orders and content. To go back to earlier code and keep the data, use the releases.",
    rewindShort: "Any moment of the last 30 days. Files stay as they are.",
    rewindChoose: "Choose a time…",
    rewind: "Go back to an earlier time",
    rewindTo: "Take the records back to",
    rewindHint: "It can be up to a few minutes earlier than you choose. Files stay.",
    rewindAsk: "Take the records back?",
    rewindWhy:
      "Everything that was saved since then goes away: orders, messages, and changes in Studio. You can undo it for 30 days.",
    rewindYes: "Take them back",
    backup: "A copy on your computer",
    backupWhy:
      "It has all records and files, and a site in another account can start from it. This command makes it:",
    copyCommand: "Copy the command",
    signOutIt: "Sign out…",
    signOutAll: "Sign everybody out",
    signOutAllWhy:
      "Gives the site another key. Visitors and staff sign in again, and staff connect their authenticator apps again.",
    signOutAllAsk: "Sign everybody out of this site?",
    signedOut: "Everybody is signed out",

    move: "Move to another organization",
    moveShort: (organization: string) =>
      `It is in ${organization} now. It keeps its data, domains and secrets.`,
    moveChoose: "Move…",
    moveTo: "Organization",
    moveNow:
      "It moves at once. Its deploy keys and its previews end, and only the other organization can open and deploy it then.",
    moveIt: "Move it now",
    offerWhy: (organization: string) =>
      `An owner of ${organization} has to accept it first, and gets an email about it. Until then nothing changes, and you can take the offer back.`,
    offerIt: (organization: string) => `Offer it to ${organization}`,
    moved: (organization: string) => `It is in ${organization} now`,
    movesLater: (organization: string) => `The owners of ${organization} have an email about it`,

    offline: {
      title: "Take the site offline",
      why: "Visitors find no site, and nobody can deploy. Its previews end for good. The data, the files and Studio stay.",
      start: "Take offline…",
      doIt: "Take it offline",
      done: "The site goes offline now",
    },
    pause: {
      title: "Pause deployments",
      why: "Nobody can preview or deploy this site until an owner allows it again. Its previews end for good. Nothing of it is online yet, so visitors notice nothing.",
      start: "Pause…",
      doIt: "Pause deployments",
      done: "Deployments are paused",
    },
    stopReason: "The reason, for the other owners",
    delete: "Delete the site",
    deleteIt: "Delete…",
    deleteWhy:
      "It goes offline at once, and its previews end for good. Its records, files and Studio go in a week, and until then an owner can bring it back. Nobody can use its name again.",
    deleteAsk: (name: string) => `Delete ${name}?`,

    general: "General",
    ending: "Pause or delete",
    onlyOwners: "An owner of the organization can change this.",
    afterItIsAllowed: "This works again once an owner allows deployments.",
    noRecordsYet: "No records yet",
    noRecordsYetWhy:
      "The site has records from its first release on. Here you can then copy them or take them back to an earlier time.",
    afterItIsOnline: "This works again once the site is online.",
    afterItIsBack: "Its settings are here again once an owner has brought it back.",
  },
  fr: {
    domains: "Domaines",
    domainsWhy:
      "Les visiteurs trouvent le site à chacune de ces adresses. Les e-mails et les paiements mènent à la principale.",
    ownAddress: "Mène toujours ici",
    alsoLeads: "Mène aussi ici",
    notYetLeads: "Ne mène pas encore ici",
    noDomainYet: "Un domaine vient après la première version",
    noDomainYetWhy: (host) =>
      `Avant cela, il ne mènerait à rien. La première version est mise en ligne à ${host}, et vous pouvez alors ajouter votre domaine ici.`,
    moreFor: (what) => `Plus pour ${what}`,
    isMain: (domain) => `${domain} est maintenant l'adresse principale`,
    addDomain: "Ajouter un domaine",
    domain: "Domaine",
    domainHint: "Par exemple www.example.com. Il vous faut un accès à l'endroit où il est géré.",
    domainAdded: "Le domaine est ajouté",
    main: "Adresse principale",
    states: {
      unproven: "L'enregistrement TXT n'est pas encore là",
      waiting: "En attente de son adresse ou de son certificat",
      ready: "Les visiteurs arrivent sur le site",
    },
    records:
      "Créez ces enregistrements là où le domaine est géré. Il peut falloir une demi-heure pour qu'ils apparaissent.",
    recordType: "Type",
    recordName: "Nom",
    recordValue: "Valeur",
    copy: (what) => `Copier : ${what}`,
    lookAgain: "Vérifier",
    makeMain: "En faire l'adresse principale",
    removeDomain: "Retirer le domaine",
    removeDomainAsk: (domain) => `Retirer ${domain} ?`,
    removeDomainWhy: "Les visiteurs n'y trouvent plus le site.",

    secrets: "Secrets",
    secretsWhy:
      "Clés et mots de passe d'autres services. Personne ne peut relire une valeur, même pas vous.",
    noSecrets: "Aucun n'est enregistré",
    secretsNotRead: "Les noms n'ont pas pu être chargés. Rechargez la page.",
    newSecret: "Enregistrer un secret",
    replace: "Remplacer",
    secretName: "Nom",
    secretNameHint: "En majuscules, comme dans le code du site, par exemple WEATHER_KEY.",
    secretValue: "Valeur",
    reader: "Qui le lit",
    readers: {
      site: "Le code du site",
      runtime: "Pakshi, pour les paiements, les e-mails ou la connexion avec Google",
    },
    secretSaved: "Enregistré",
    saveSecret: "Enregistrer",
    missing: "Manquants",
    required: "Nécessaire pour publier",
    requiredWhy:
      "Le dernier build ne peut pas être mis en ligne sans eux. Quand ils sont tous enregistrés, il continue tout seul.",
    forPaying: "Nécessaire pour les paiements",
    forPayingWhy:
      "Personne ne peut payer tant qu'ils ne sont pas enregistrés. Pas besoin de déployer à nouveau.",
    payWith: (company) => `Pour les paiements avec ${company}`,
    set: "Enregistrer",
    deleteSecret: "Supprimer",
    deleteSecretAsk: (name) => `Supprimer ${name} ?`,
    deleteSecretWhy: "Ce qui en a besoin s'arrête. Un déploiement attend qu'il soit de nouveau là.",

    keys: "Clés de déploiement",
    keysWhy:
      "Pour un service qui déploie ce site sans personne, comme GitHub Actions. Une clé peut déployer, créer un aperçu, revenir en arrière et lire l'état, et rien d'autre.",
    noKeys: "Aucune clé de déploiement.",
    newKey: "Créer une clé",
    keyFor: "À quoi elle sert",
    keyForHint: "Par exemple GitHub Actions.",
    keyMade: "Copiez la clé maintenant. Personne ne pourra la revoir.",
    keyStore: (address) =>
      `Enregistrez-la dans le service comme secret PAKSHI_DEPLOY_KEY. Donnez à PAKSHI_CLOUD la valeur ${address}.`,
    madeBy: (by) => `Créée par ${by}`,
    usedAt: (when) => `Utilisée ${when}`,
    neverUsed: "Jamais utilisée",
    keyEnded: "Terminée",
    keyDead: "Ne fonctionne plus, car la personne qui l'a créée n'est plus ici",
    endKey: "Y mettre fin",
    endKeyAsk: (name) => `Mettre fin à la clé ${name} ?`,
    endKeyWhy: "Ce qui déploie avec elle ne le peut plus à partir de maintenant.",

    emails: "E-mails",
    emailsWhy: (notices, letters) =>
      `Ce site peut envoyer ${notices} reçus et autres avis par jour, et ${letters} lettres. Le reste attend qu'il y ait de nouveau de la place. Les codes de connexion ne comptent pas dans ces limites et continuent d'être envoyés une fois ces limites atteintes.`,
    changeEmails: "Changer le nombre",
    notices: "Reçus et autres avis par jour",
    noticesHint: (forAll) =>
      `Laissez ce champ vide pour le nombre de tous les sites, qui est ${forAll}. Il faut parfois une minute avant que cela compte.`,
    emailsSaved: "Enregistré",

    data: "Données",
    dataWhy:
      "Ceci fait revenir ce que les gens ont saisi, comme les commandes et le contenu. Pour revenir à un code plus ancien et garder les données, utilisez les versions.",
    rewindShort: "N'importe quel moment des 30 derniers jours. Les fichiers ne changent pas.",
    rewindChoose: "Choisir un moment…",
    rewind: "Revenir à un moment passé",
    rewindTo: "Ramener les données à",
    rewindHint: "Cela peut être quelques minutes plus tôt que votre choix. Les fichiers restent.",
    rewindAsk: "Ramener les données en arrière ?",
    rewindWhy:
      "Tout ce qui a été enregistré depuis disparaît : commandes, messages et changements dans Studio. Vous pouvez l'annuler pendant 30 jours.",
    rewindYes: "Les ramener",
    backup: "Une copie sur votre ordinateur",
    backupWhy:
      "Elle contient toutes les données et tous les fichiers, et un site dans un autre compte peut en partir. Cette commande la crée :",
    copyCommand: "Copier la commande",
    signOutIt: "Déconnecter…",
    signOutAll: "Déconnecter tout le monde",
    signOutAllWhy:
      "Donne une autre clé au site. Les visiteurs et l'équipe se connectent à nouveau, et l'équipe reconnecte ses applications d'authentification.",
    signOutAllAsk: "Déconnecter tout le monde de ce site ?",
    signedOut: "Tout le monde est déconnecté",

    move: "Donner à une autre organisation",
    moveShort: (organization) =>
      `Il est dans ${organization}. Il garde ses données, ses domaines et ses secrets.`,
    moveChoose: "Donner…",
    moveTo: "Organisation",
    moveNow:
      "Le changement est immédiat. Ses clés de déploiement et ses aperçus prennent fin, et seule l'autre organisation peut alors l'ouvrir et le déployer.",
    moveIt: "Le donner maintenant",
    offerWhy: (organization) =>
      `Un propriétaire de ${organization} doit d'abord l'accepter, et reçoit un e-mail. D'ici là rien ne change, et vous pouvez retirer l'offre.`,
    offerIt: (organization) => `Le proposer à ${organization}`,
    moved: (organization) => `Il est maintenant dans ${organization}`,
    movesLater: (organization) => `Les propriétaires de ${organization} ont reçu un e-mail`,

    offline: {
      title: "Mettre le site hors ligne",
      why: "Les visiteurs ne trouvent aucun site, et personne ne peut déployer. Ses aperçus prennent fin pour de bon. Les données, les fichiers et Studio restent.",
      start: "Mettre hors ligne…",
      doIt: "Mettre hors ligne",
      done: "Le site est mis hors ligne",
    },
    pause: {
      title: "Mettre les déploiements en pause",
      why: "Personne ne peut prévisualiser ni déployer ce site tant qu'un propriétaire ne l'autorise pas de nouveau. Ses aperçus prennent fin pour de bon. Rien n'est encore en ligne, donc les visiteurs ne remarquent rien.",
      start: "Mettre en pause…",
      doIt: "Mettre en pause",
      done: "Les déploiements sont en pause",
    },
    stopReason: "La raison, pour les autres propriétaires",
    delete: "Supprimer le site",
    deleteIt: "Supprimer…",
    deleteWhy:
      "Il est hors ligne tout de suite, et ses aperçus prennent fin pour de bon. Ses données, ses fichiers et son Studio partent dans une semaine, et d'ici là un propriétaire peut le faire revenir. Personne ne peut réutiliser son nom.",
    deleteAsk: (name) => `Supprimer ${name} ?`,

    general: "Général",
    ending: "Mettre en pause ou supprimer",
    onlyOwners: "Un propriétaire de l'organisation peut changer ceci.",
    afterItIsAllowed: "Ceci fonctionne de nouveau quand un propriétaire autorise les déploiements.",
    noRecordsYet: "Pas encore de données",
    noRecordsYetWhy:
      "Le site a des données dès sa première version. Vous pouvez alors les copier ici, ou les ramener à un moment passé.",
    afterItIsOnline: "Ceci fonctionne de nouveau une fois que le site est en ligne.",
    afterItIsBack: "Ses réglages reviennent quand un propriétaire l'a fait revenir.",
  },
});
