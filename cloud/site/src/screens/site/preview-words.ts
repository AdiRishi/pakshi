import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    title: "Previews",
    why: "Each preview keeps its build and has its own data, Studio and test inbox. Payments are simulated, and emails go to that inbox instead of people. Anybody with the link can open it.",
    noneWhy:
      "No preview is open. This command, in the folder of the website, makes one with a link, data, Studio and test inbox of its own. The site itself stays as it is.",
    copyCommand: "Copy the command",
    build: (build: string) => `Build ${build}`,
    dates: (made: string, ends: string) => `Made ${made}. Ends ${ends}.`,
    copyLink: "Copy the link",
    live: "Online now",
    refused: "Not published",
    refusedWhy:
      "The last try to publish this build was refused. The reason is at the top of this page.",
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
    publishAsk: (build: string, site: string) => `Publish build ${build} of ${site}?`,
    publishFirst: (host: string) =>
      `Visitors get it at ${host}, where nothing is online yet. The content, orders and staff of the preview stay behind, so the live site starts without them.`,
    publishNext: (release: number) =>
      `Visitors get it instead of release ${release}. The live data stays as it is, and what was entered in the preview stays behind.`,
    publishOlder: (release: number, by: string | null) =>
      `Release ${release}${by ? `, by ${by},` : ""} went online after this preview was made. What it changed goes away, unless this build has it too.`,
    leavesBehind: (values: string, day: string) =>
      `This build doesn't use some saved values any more: ${values}. They are kept until ${day}, for a release that uses them again.`,
    leavesUnknown: "Nobody can say now which saved values it leaves behind.",
    inEntries: (place: string, count: number) =>
      `${place} in ${count === 1 ? "1 entry" : `${count} entries`}`,
    publishSecrets:
      "If it needs a secret that isn't set, nothing goes online, and this page says which.",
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
    why: "Chaque aperçu garde son build et a ses propres données, son Studio et sa boîte de test. Les paiements sont simulés, et les e-mails vont dans cette boîte et à personne d'autre. Toute personne qui a le lien peut l'ouvrir.",
    noneWhy:
      "Aucun aperçu n'est ouvert. Cette commande, dans le dossier du site, en crée un avec son propre lien, ses données, son Studio et sa boîte de test. Le site lui-même ne change pas.",
    copyCommand: "Copier la commande",
    build: (build) => `Build ${build}`,
    dates: (made, ends) => `Créé ${made}. Se termine ${ends}.`,
    copyLink: "Copier le lien",
    live: "En ligne",
    refused: "Pas publié",
    refusedWhy:
      "Le dernier essai de publier ce build a été refusé. La raison est en haut de cette page.",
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
    publishAsk: (build, site) => `Publier le build ${build} de ${site} ?`,
    publishFirst: (host) =>
      `Les visiteurs le reçoivent à ${host}, où rien n'est encore en ligne. Le contenu, les commandes et l'équipe de l'aperçu n'y vont pas, donc le site en ligne commence sans eux.`,
    publishNext: (release) =>
      `Les visiteurs le reçoivent à la place de la version ${release}. Les données en ligne restent comme elles sont, et ce qui a été saisi dans l'aperçu n'y va pas.`,
    publishOlder: (release, by) =>
      `La version ${release}${by ? `, de ${by},` : ""} a été mise en ligne après la création de cet aperçu. Ce qu'elle a changé disparaît, sauf si ce build l'a aussi.`,
    leavesBehind: (values, day) =>
      `Ce build n'utilise plus certaines valeurs enregistrées : ${values}. Elles sont gardées jusqu'au ${day}, pour une version qui les utilise à nouveau.`,
    leavesUnknown: "Personne ne peut dire maintenant quelles valeurs il laisse de côté.",
    inEntries: (place, count) => `${place} dans ${count === 1 ? "1 entrée" : `${count} entrées`}`,
    publishSecrets:
      "S'il lui faut un secret qui n'est pas enregistré, rien n'est mis en ligne, et cette page dit lequel.",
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
