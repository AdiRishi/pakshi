import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    domains: "Domains",
    domainsWhy: (host: string) =>
      `The site is always at ${host}. A domain of its own comes in addition, and emails and payments then lead there.`,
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
    lookAgain: "Look again",
    lookedAgain: "It is as Cloudflare says now",
    makeMain: "Make it the main address",
    removeDomain: "Remove",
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
    required: "The site can't go online without these",
    requiredWhy: "Once all of them are saved, the deployment goes on by itself.",
    forPaying: "Nobody can pay without these",
    forPayingWhy: "Nobody has to deploy again.",
    set: "Set",
    deleteSecret: "Delete",
    deleteSecretAsk: (name: string) => `Delete ${name}?`,
    deleteSecretWhy: "What needs it stops working. A deployment waits until it is there again.",

    keys: "Deploy keys",
    keysWhy:
      "For a service that deploys this site without a person, such as GitHub Actions. A key can deploy, make a preview, go back and read the state, and nothing else.",
    noKeys: "No deploy key yet",
    newKey: "Make a key",
    keyFor: "What it is for",
    keyForHint: "Such as GitHub Actions.",
    keyMade: "Copy the key now. Nobody can see it again.",
    keyStore: (address: string) =>
      `Store it in the service as the secret PAKSHI_DEPLOY_KEY. Set PAKSHI_CLOUD to ${address}.`,
    madeBy: (by: string, used: string | null) =>
      used ? `Made by ${by}, last used ${used}` : `Made by ${by}, never used`,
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
      "Cloudflare keeps every state of the last 30 days, so a mistake can be undone without a backup.",
    rewind: "Go back to an earlier time",
    rewindTo: "Take the records back to",
    rewindHint: "It can be up to a few minutes earlier than you choose. Files stay.",
    rewindAsk: "Take the records back?",
    rewindWhy:
      "Everything that was saved since then goes away: orders, messages, and changes in Studio. You can undo it for 30 days.",
    rewindYes: "Take them back",
    rewindStarted: "The records go back now",
    backup: "A copy on your computer",
    backupWhy:
      "It has all records and files, and a site in another account can start from it. This command makes it:",
    copyCommand: "Copy the command",
    signOutAll: "Sign everybody out",
    signOutAllWhy:
      "Gives the site another key. Visitors and staff sign in again, and staff connect their authenticator apps again.",
    signOutAllAsk: "Sign everybody out of this site?",
    signedOut: "Everybody is signed out",

    move: "Move to another team",
    moveWhy:
      "The site stays as it is. Its deploy keys and its previews end, and only the other team can open and deploy it then. If you don't lead that team, one of its leads has to accept it first.",
    moveTo: "Team",
    moveNow:
      "It moves at once. Its deploy keys and its previews end, and only the other team can open and deploy it then.",
    moveIt: "Move it now",
    offerWhy: (team: string) =>
      `A lead of ${team} has to accept it first, and gets an email about it. Until then nothing changes, and you can take the offer back.`,
    offerIt: (team: string) => `Offer it to ${team}`,
    moved: (team: string) => `It is in ${team} now`,
    movesLater: (team: string) => `The leads of ${team} have an email about it`,

    offline: {
      title: "Take the site offline",
      why: "Visitors find no site, and nobody can deploy. Its previews end for good. The data, the files and Studio stay.",
      doIt: "Take it offline",
      done: "The site goes offline now",
    },
    pause: {
      title: "Pause deployments",
      why: "Nobody can preview or deploy this site until a lead allows it again. Its previews end for good. Nothing of it is online yet, so visitors notice nothing.",
      doIt: "Pause deployments",
      done: "Deployments are paused",
    },
    stopReason: "The reason, for the other leads",
    delete: "Delete the site",
    deleteWhy:
      "It goes offline at once, and its previews end for good. Its records, files and Studio go in a week, and until then a lead can bring it back. Nobody can use its name again.",
    deleteAsk: (name: string) => `Delete ${name}?`,

    onlyLeads: "A lead of the team can change this.",
    noRecordsYet: "It has records once it is online.",
    afterItIsOnline: "This works again once the site is online.",
    afterItIsBack: "Its settings are here again once a lead has brought it back.",
  },
  fr: {
    domains: "Domaines",
    domainsWhy: (host) =>
      `Le site est toujours à ${host}. Son propre domaine vient en plus, et les e-mails et les paiements y mènent alors.`,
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
    lookAgain: "Vérifier à nouveau",
    lookedAgain: "C'est ce que dit Cloudflare maintenant",
    makeMain: "En faire l'adresse principale",
    removeDomain: "Retirer",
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
    required: "Le site ne peut pas être mis en ligne sans ceux-ci",
    requiredWhy: "Quand ils sont tous enregistrés, le déploiement continue tout seul.",
    forPaying: "Personne ne peut payer sans ceux-ci",
    forPayingWhy: "Pas besoin de déployer à nouveau.",
    set: "Enregistrer",
    deleteSecret: "Supprimer",
    deleteSecretAsk: (name) => `Supprimer ${name} ?`,
    deleteSecretWhy: "Ce qui en a besoin s'arrête. Un déploiement attend qu'il soit de nouveau là.",

    keys: "Clés de déploiement",
    keysWhy:
      "Pour un service qui déploie ce site sans personne, comme GitHub Actions. Une clé peut déployer, créer un aperçu, revenir en arrière et lire l'état, et rien d'autre.",
    noKeys: "Aucune clé de déploiement",
    newKey: "Créer une clé",
    keyFor: "À quoi elle sert",
    keyForHint: "Par exemple GitHub Actions.",
    keyMade: "Copiez la clé maintenant. Personne ne pourra la revoir.",
    keyStore: (address) =>
      `Enregistrez-la dans le service comme secret PAKSHI_DEPLOY_KEY. Donnez à PAKSHI_CLOUD la valeur ${address}.`,
    madeBy: (by, used) =>
      used
        ? `Créée par ${by}, utilisée pour la dernière fois ${used}`
        : `Créée par ${by}, jamais utilisée`,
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
      "Cloudflare garde chaque état des 30 derniers jours. Une erreur s'annule donc sans sauvegarde.",
    rewind: "Revenir à un moment passé",
    rewindTo: "Ramener les données à",
    rewindHint: "Cela peut être quelques minutes plus tôt que votre choix. Les fichiers restent.",
    rewindAsk: "Ramener les données en arrière ?",
    rewindWhy:
      "Tout ce qui a été enregistré depuis disparaît : commandes, messages et changements dans Studio. Vous pouvez l'annuler pendant 30 jours.",
    rewindYes: "Les ramener",
    rewindStarted: "Les données reviennent en arrière",
    backup: "Une copie sur votre ordinateur",
    backupWhy:
      "Elle contient toutes les données et tous les fichiers, et un site dans un autre compte peut en partir. Cette commande la crée :",
    copyCommand: "Copier la commande",
    signOutAll: "Déconnecter tout le monde",
    signOutAllWhy:
      "Donne une autre clé au site. Les visiteurs et l'équipe se connectent à nouveau, et l'équipe reconnecte ses applications d'authentification.",
    signOutAllAsk: "Déconnecter tout le monde de ce site ?",
    signedOut: "Tout le monde est déconnecté",

    move: "Donner à une autre équipe",
    moveWhy:
      "Le site reste comme il est. Ses clés de déploiement et ses aperçus prennent fin, et seule l'autre équipe peut alors l'ouvrir et le déployer. Si vous n'êtes pas responsable de cette équipe, un de ses responsables doit d'abord l'accepter.",
    moveTo: "Équipe",
    moveNow:
      "Le changement est immédiat. Ses clés de déploiement et ses aperçus prennent fin, et seule l'autre équipe peut alors l'ouvrir et le déployer.",
    moveIt: "Le donner maintenant",
    offerWhy: (team) =>
      `Un responsable de ${team} doit d'abord l'accepter, et reçoit un e-mail. D'ici là rien ne change, et vous pouvez retirer l'offre.`,
    offerIt: (team) => `Le proposer à ${team}`,
    moved: (team) => `Il est maintenant dans ${team}`,
    movesLater: (team) => `Les responsables de ${team} ont reçu un e-mail`,

    offline: {
      title: "Mettre le site hors ligne",
      why: "Les visiteurs ne trouvent aucun site, et personne ne peut déployer. Ses aperçus prennent fin pour de bon. Les données, les fichiers et Studio restent.",
      doIt: "Mettre hors ligne",
      done: "Le site est mis hors ligne",
    },
    pause: {
      title: "Mettre les déploiements en pause",
      why: "Personne ne peut prévisualiser ni déployer ce site tant qu'un responsable ne l'autorise pas de nouveau. Ses aperçus prennent fin pour de bon. Rien n'est encore en ligne, donc les visiteurs ne remarquent rien.",
      doIt: "Mettre en pause",
      done: "Les déploiements sont en pause",
    },
    stopReason: "La raison, pour les autres responsables",
    delete: "Supprimer le site",
    deleteWhy:
      "Il est hors ligne tout de suite, et ses aperçus prennent fin pour de bon. Ses données, ses fichiers et son Studio partent dans une semaine, et d'ici là un responsable peut le faire revenir. Personne ne peut réutiliser son nom.",
    deleteAsk: (name) => `Supprimer ${name} ?`,

    onlyLeads: "Un responsable de l'équipe peut changer ceci.",
    noRecordsYet: "Il a des données une fois qu'il est en ligne.",
    afterItIsOnline: "Ceci fonctionne de nouveau une fois que le site est en ligne.",
    afterItIsBack: "Ses réglages reviennent quand un responsable l'a fait revenir.",
  },
});
