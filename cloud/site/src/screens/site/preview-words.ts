import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    title: "Previews",
    none: "No preview is open",
    another: "Make another one",
    all: (count: number) => `All ${count} previews`,
    toReview: "To review",
    stopped: "Nobody can make a preview now",
    stoppedWhy:
      "The previews ended when the site was stopped. New previews are possible when deployments resume.",
    why: "Each preview keeps its build and has its own data, Studio and test inbox. Payments are simulated, and emails go to that inbox instead of people. Anybody with the link can open it.",
    noneWhy:
      "This command, in the folder of the website, makes one with a link, data, Studio and test inbox of its own. The site itself stays as it is.",
    copyCommand: "Copy the command",
    build: (build: string) => `Build ${build}`,
    dates: (made: string, ends: string) => `Made ${made}. Ends ${ends}.`,
    copyLink: "Copy the link",
    live: "Online now",
    refused: "Not published",
    newerWhy: (release: number, by: string | null) =>
      `${by ? `${by} put release ${release} online` : `Release ${release} went online`} after this preview was made.`,

    open: "Open the preview",
    studio: "Studio",
    studioOf: (build: string) => `Studio of build ${build}`,
    studioWhy:
      "This Studio belongs to the preview. What you change in it stays there, and doesn't reach the live site.",
    studioFirst: (email: string) =>
      `The first time, come in as an owner. A link for ${email} opens, and you choose a password. It works once.`,
    studioAgain: "After that, sign in with the password. A new link would set another one.",
    becomeOwner: "Become an owner",
    signIn: "Sign in",

    inbox: "Test inbox",
    inboxOf: (build: string) => `Test inbox of build ${build}`,
    inboxWhy: "What this preview would have sent. Nobody else got it.",
    noEmails: "No messages yet",
    noEmailsWhy: "Sign-in codes, receipts and every other email of this preview come here.",
    look: "Look for new messages",
    to: (address: string) => `To ${address}`,

    publish: "Publish this build",
    publishWith: (count: number): string =>
      count === 1 ? "Save the secret and publish" : "Save the secrets and publish",
    notChecked: (why: string) => `This build couldn't be checked, so nothing was published. ${why}`,
    goesTo: "Visitors get it at",
    nowLive: "Online now",
    releaseIs: (release: number, build: string) => `Release ${release}, build ${build}`,
    nothing: "Nothing yet",
    thisBuild: "This build",
    made: (when: string) => `previewed ${when}`,
    staysBehind: "Stays in the preview",
    staysBehindWhat: "Its content, orders, staff and test emails",
    needs: (count: number) =>
      count === 1 ? "It needs a secret first" : `It needs ${count} secrets first`,
    needsSetter:
      "This build needs secrets. Ask someone with permission to save them before you publish.",
    needsWhy:
      "A preview runs without secrets. Give the values for the live site. Nobody can read them again.",
    noPayments: "Nobody can pay at first",
    noPaymentsWhy: (names: string) =>
      `The site goes online without ${names}. Payments will work once someone saves the secrets.`,
    leavesTitle: "Review changes to saved data",
    publishAsk: (build: string, site: string) => `Publish build ${build} of ${site}?`,
    publishFirst: "This is the first release. The live site starts with data of its own.",
    publishNext: (release: number) =>
      `This build replaces release ${release} and uses the live site's data.`,
    publishOlder: "What that release changed goes away, unless this build has it too.",
    leavesBehind: (values: string, day: string) =>
      `This build no longer uses ${values}. If you publish now, the 30-day rollback window runs until ${day}. After that, nightly cleanup permanently deletes each value once no supported release needs it.`,
    nestedValues:
      "Editing a list or rich text can overwrite nested values sooner. Rollback does not undo edits.",
    leavesUnknown: "Nobody can say now which saved values it leaves behind.",
    inEntries: (place: string, count: number) =>
      `${place} in ${count === 1 ? "1 entry" : `${count} entries`}`,
    busy: (site: string) =>
      `Another change of ${site} is on its way, so nothing was published. Wait until it is done, then look at the preview again.`,
    gone: "This preview has ended. Nothing was published.",

    more: (preview: string) => `More for ${preview}`,
    end: "End the preview",
    endAsk: (build: string) => `End the preview of build ${build}?`,
    endWhy: (site: string) =>
      `Everything that was entered in it is deleted for good, and nobody can publish this build from here any more. Its link and its Studio stop working once Pakshi has removed them. Nothing else of ${site} changes.`,
    ended: (build: string) => `The preview of build ${build} has ended`,
    leaving:
      "Its link can still work until Pakshi has removed it. That goes on by itself, and nobody has to do anything.",
  },
  fr: {
    title: "Aperçus avant mise en ligne",
    none: "Aucun aperçu n'est ouvert",
    another: "En créer un autre",
    all: (count) => `Les ${count} aperçus`,
    toReview: "À examiner",
    stopped: "Personne ne peut créer d'aperçu maintenant",
    stoppedWhy:
      "Les aperçus ont pris fin quand le site a été arrêté. Vous pourrez en voir de nouveaux à la reprise des déploiements.",
    why: "Chaque aperçu garde son build et a ses propres données, son Studio et sa boîte de test. Les paiements sont simulés, et les e-mails vont dans cette boîte et à personne d'autre. Toute personne qui a le lien peut l'ouvrir.",
    noneWhy:
      "Cette commande, dans le dossier du site, en crée un avec son propre lien, ses données, son Studio et sa boîte de test. Le site lui-même ne change pas.",
    copyCommand: "Copier la commande",
    build: (build) => `Build ${build}`,
    dates: (made, ends) => `Créé ${made}. Se termine ${ends}.`,
    copyLink: "Copier le lien",
    live: "En ligne",
    refused: "Pas publié",
    newerWhy: (release, by) =>
      `${by ? `${by} a mis la version ${release} en ligne` : `La version ${release} a été mise en ligne`} après la création de cet aperçu.`,

    open: "Ouvrir l'aperçu",
    studio: "Studio",
    studioOf: (build) => `Studio du build ${build}`,
    studioWhy:
      "Ce Studio appartient à l'aperçu. Ce que vous y changez y reste, et n'arrive pas sur le site en ligne.",
    studioFirst: (email) =>
      `La première fois, entrez comme propriétaire. Un lien pour ${email} s'ouvre, et vous choisissez un mot de passe. Il fonctionne une fois.`,
    studioAgain:
      "Ensuite, connectez-vous avec le mot de passe. Un nouveau lien en ferait choisir un autre.",
    becomeOwner: "Devenir propriétaire",
    signIn: "Se connecter",

    inbox: "Boîte de test",
    inboxOf: (build) => `Boîte de test du build ${build}`,
    inboxWhy: "Ce que cet aperçu aurait envoyé. Personne d'autre ne l'a reçu.",
    noEmails: "Aucun message pour l'instant",
    noEmailsWhy:
      "Les codes de connexion, les reçus et tous les e-mails de cet aperçu arrivent ici.",
    look: "Chercher de nouveaux messages",
    to: (address) => `À ${address}`,

    publish: "Publier ce build",
    publishWith: (count) =>
      count === 1 ? "Enregistrer le secret et publier" : "Enregistrer les secrets et publier",
    notChecked: (why) => `Ce build n'a pas pu être vérifié, donc rien n'a été publié. ${why}`,
    goesTo: "Les visiteurs le reçoivent à",
    nowLive: "En ligne",
    releaseIs: (release, build) => `Version ${release}, build ${build}`,
    nothing: "Rien pour l'instant",
    thisBuild: "Ce build",
    made: (when) => `prévisualisé ${when}`,
    staysBehind: "Reste dans l'aperçu",
    staysBehindWhat: "Son contenu, ses commandes, son équipe et ses e-mails de test",
    needs: (count) =>
      count === 1 ? "Il lui faut d'abord un secret" : `Il lui faut d'abord ${count} secrets`,
    needsSetter:
      "Ce build nécessite des secrets. Demandez à une personne autorisée de les enregistrer avant de publier.",
    needsWhy:
      "Un aperçu fonctionne sans secrets. Donnez les valeurs du site en ligne. Personne ne pourra les relire.",
    noPayments: "Personne ne peut payer au début",
    noPaymentsWhy: (names) =>
      `Le site est mis en ligne sans ${names}. Les paiements fonctionneront dès que quelqu'un aura enregistré les secrets.`,
    leavesTitle: "Vérifiez les modifications des données enregistrées",
    publishAsk: (build, site) => `Publier le build ${build} de ${site} ?`,
    publishFirst: "C'est la première version. Le site en ligne commence avec ses propres données.",
    publishNext: (release) =>
      `Ce build remplace la version ${release} et utilise les données du site en ligne.`,
    publishOlder: "Ce que cette version a changé disparaît, sauf si ce build l'a aussi.",
    leavesBehind: (values, day) =>
      `Ce build n'utilise plus ${values}. Si vous publiez maintenant, vous avez 30 jours pour revenir à la version actuelle, jusqu'au ${day}. Passé ce délai, le nettoyage nocturne supprime définitivement chaque valeur dès qu'aucune version prise en charge n'en a besoin.`,
    nestedValues:
      "Modifier une liste ou un texte enrichi peut écraser les valeurs imbriquées plus tôt. Revenir à une version précédente n'annule pas les modifications.",
    leavesUnknown: "Personne ne peut dire maintenant quelles valeurs il laisse de côté.",
    inEntries: (place, count) => `${place} dans ${count === 1 ? "1 entrée" : `${count} entrées`}`,
    busy: (site) =>
      `Un autre changement est en route pour ${site}, donc rien n'a été publié. Attendez qu'il soit terminé, puis regardez de nouveau l'aperçu.`,
    gone: "Cet aperçu est terminé. Rien n'a été publié.",

    more: (preview) => `Plus pour ${preview}`,
    end: "Mettre fin à l'aperçu",
    endAsk: (build) => `Mettre fin à l'aperçu du build ${build} ?`,
    endWhy: (site) =>
      `Tout ce qui y a été saisi est supprimé pour de bon, et personne ne peut plus publier ce build d'ici. Son lien et son Studio s'arrêtent quand Pakshi les a retirés. Rien d'autre ne change pour ${site}.`,
    ended: (build) => `L'aperçu du build ${build} est terminé`,
    leaving:
      "Son lien peut encore fonctionner tant que Pakshi ne l'a pas retiré. Cela continue tout seul, et personne n'a rien à faire.",
  },
});
