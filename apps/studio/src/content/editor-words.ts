import { inLanguages } from "../i18n/words.ts";
import { inside } from "./list-words.ts";

export const words = inLanguages({
  en: {
    untitled: "Untitled",
    newIn: (list: string) => `New in ${list}`,
    saving: "Saving…",
    notSaved: "Not saved yet",
    saved: "Saved",
    keptWhy: "Your team sees what you change here. Visitors see it once you publish it.",
    isDeleted: "Somebody has deleted this",
    isDeletedWhy: "What you wrote is still here. Bring it back to save that, or copy it.",
    isDeletedCopy: "What you wrote is still here, so you can copy it.",
    bringItBack: "Bring it back",
    somebody: "Somebody",
    steps: {
      publish: (name: string) => `${name} published this since you opened it`,
      unpublish: (name: string) => `${name} took this offline since you opened it`,
      schedule: (name: string) => `${name} planned when this goes online since you opened it`,
      unschedule: (name: string) => `${name} took back the plan for this since you opened it`,
      replace_picture: (name: string) => `${name} replaced a picture in this since you opened it`,
      replace_file: (name: string) => `${name} replaced a file in this since you opened it`,
      change_picture: (name: string) =>
        `${name} changed the name, the point or the description of a picture in this since you opened it`,
      change_file: (name: string) => `${name} renamed a file in this since you opened it`,
    },
    byTime: {
      due: "This went online as planned since you opened it",
      over: "This went offline as planned since you opened it",
    },
    gotIt: "OK",
    news: (name: string) => `${name} has changed this since you opened it`,
    newsWhy: "Look at it before you publish.",
    seeNews: "See what changed",
    newsTitle: (name: string) => `What ${name} changed`,
    newsLook: "It is in the draft already. Put back what shouldn't stay.",
    failed: "This couldn't be saved",
    failedWhy: "What you wrote is still here.",
    retry: "Try again",

    openPage: "Open the page",
    more: "Later, versions and more",

    publish: "Publish",
    publishIn: (languages: readonly string[]) =>
      `Publish in ${new Intl.ListFormat("en").format(languages)}`,
    publishTitle: (title: string) => `Publish “${title}”?`,
    publishWhy: "Visitors see it at once.",
    isOnline: "It's online",
    savedBy: (moment: string, name: string) => `The draft saved ${moment}, by ${name}`,
    nothingDone: "Nothing has gone out. Look at the changes, then decide again.",
    movedOn: "A colleague changed where this stands while the question was open",
    movedOnWhy: "The text is the same. Confirm again if you still want this.",
    later: "Publish later…",
    laterTitle: (title: string) => `Publish “${title}” later`,
    laterWhy: "It goes online by itself, as it is now. What changes after that isn't in it.",
    when: "Day and time",
    whenPast: "Choose a time that is still to come.",
    publishAt: (moment: string) => `Publish: ${moment}`,
    languages: "Languages",
    standing: {
      draft: (language: string) => `${language}, not online yet`,
      changed: (language: string) => `${language}, online with changes`,
      published: (language: string) => language,
    },
    isPlanned: (moment: string) => `It goes online: ${moment}`,
    goesOnline: (moment: string, languages: readonly string[]) =>
      languages.length
        ? `This goes online in ${new Intl.ListFormat("en").format(languages)}: ${moment}`
        : `This goes online: ${moment}`,
    goesOnlineOld: (moment: string, languages: readonly string[]) =>
      languages.length
        ? `This goes online in ${new Intl.ListFormat("en").format(languages)} without the latest changes: ${moment}`
        : `This goes online without the latest changes: ${moment}`,
    oldPlanWhy: "It goes online as it was when it was planned.",
    takeAlong: "Take them along",
    takeAlongTitle: "Replace the text that was planned?",
    takeAlongWhy: (languages: readonly string[], moment: string) =>
      languages.length
        ? `The draft as it is now goes online in ${new Intl.ListFormat("en").format(languages)}: ${moment}`
        : `The draft as it is now goes online: ${moment}`,
    isTakenAlong: "The latest changes go online too",
    dontPublish: "Don't publish",
    staysDraft: "It stays a draft",
    wasStopped: "This couldn't go online at the planned time",
    unfinished: (count: number) =>
      count === 1
        ? "One thing is missing before this can go online."
        : `${count} things are missing before this can go online.`,

    askReview: "Ask for a review",
    askReviewTitle: (title: string) => `Ask for a review of “${title}”?`,
    askReviewWhy:
      "Whoever may publish sees it on Home. Visitors see nothing new until they publish it.",
    isAsked: "Whoever may publish sees it on Home now",
    asks: (name: string) => `${name} asks for a review`,
    asksIn: (languages: readonly string[]) =>
      `Publish it in ${new Intl.ListFormat("en").format(languages)}, or send it back and say what should change.`,
    asksToPublish: "Publish it, or send it back and say what should change.",
    changedSinceAsked: "The draft has changed since then.",
    changedAfterReview: (name: string) => `The draft has changed since ${name} asked for a review`,
    sharedToo: (languages: readonly string[]) =>
      `What all languages share changes in ${new Intl.ListFormat("en").format(languages)} too.`,
    hasPlan: (languages: readonly string[], moment: string) =>
      `${languages.length ? new Intl.ListFormat("en").format(languages) : "This"} is planned for ${moment}`,
    planEnds: (languages: readonly string[]) =>
      `The plan for ${new Intl.ListFormat("en").format(languages)} ends.`,
    planMoves: (moment: string) => `It goes online ${moment} instead.`,
    planTakesDraft: "The draft as it is now goes online, and not the text that was planned.",
    agreesToReplace: (languages: readonly string[]) =>
      `Replace the plan for ${new Intl.ListFormat("en").format(languages)}`,
    agreeFirst: "Agree to this first, or cancel to keep the plan.",
    planUndoes: (languages: readonly string[], moment: string) =>
      `The plan for ${new Intl.ListFormat("en").format(languages)} takes a part of this back: ${moment}`,
    planUndoesWhy: (names: readonly string[]) =>
      `It has an earlier text for what all languages share: ${new Intl.ListFormat("en").format(names)}. To keep the new one, check that draft afterwards and plan it again.`,
    planShares: (names: readonly string[], languages: readonly string[]) =>
      `It also changes ${new Intl.ListFormat("en").format(names)} in ${new Intl.ListFormat("en").format(languages)}.`,
    waits: "This waits for somebody who may publish it",
    waitsWhy: "You can go on writing. They see the page as it is then.",
    withdraw: "Don't ask after all",
    isWithdrawn: "Nobody is asked any more",
    sendBack: "Send back…",
    sendBackTitle: (name: string) => `Send this back to ${name}?`,
    sendBackWhy: (name: string) => `It stays a draft, and ${name} reads your note.`,
    note: "What should change?",
    sendBackConfirm: "Send back",
    isSentBack: (name: string) => `${name} reads your note now`,
    cameBack: (name: string) => `${name} sent this back`,

    end: "Take offline later…",
    endTitle: (title: string) => `Take “${title}” offline later`,
    endWhy: "Visitors don't see it from then on, in any language. It stays here as a draft.",
    endAt: (moment: string) => `Take offline: ${moment}`,
    goesOffline: (moment: string) => `Goes offline: ${moment}`,
    stay: "Keep it online",
    stays: "It stays online",
    date: "Change the date…",
    dateTitle: (title: string) => `The date of “${title}”`,
    dateLabel: "Went online",
    dateWhy: "Your website sorts by this date and may show it. Nothing else changes.",
    dateConfirm: "Change the date",
    dateChanged: "The date is changed",
    dateToCome: "Choose a time that has passed. To publish it then, use “Publish later”.",
    takeOffline: "Take offline…",
    offlineTitle: "Take this off the website?",
    offlineWhy: "Visitors don't see it any more. It stays here as a draft.",
    offlinePlan: (moment: string) => `It was planned for ${moment}. That plan goes too.`,
    offlineConfirm: "Take offline",
    isOffline: "It's not online any more",
    delete: "Delete…",
    deleteTitle: (title: string) => `Delete “${title}”?`,
    deleteWhy: "It goes off the website too. You can bring it back for 30 days.",
    deleteConfirm: "Delete",
    deleted: (title: string) => `“${title}” is deleted`,
    duplicate: "Duplicate",
    copyInterrupted: "Copy interrupted",
    copyRetry: "You can resume this copy. If you stop, any saved draft stays in the list.",
    copyChanged: "The copy has changed",
    copyChangedWhy:
      "Studio kept the changes. Open the copy to check which translations still need work.",
    stayHere: "Stay here",
    openCopy: "Open copy",
    stopCopy: "Stop copying",
    isDuplicate: "This is the copy. Nobody sees it until you publish it.",

    changed: (count: number) => (count === 1 ? "1 change" : `${count} changes`),
    changedTitle: "Changed since it went online",
    changedWhy: "Visitors see what stands under “Online”.",
    online: "Online",
    now: "Now",
    looksSame: "Something is different here that you can't see, such as a space.",
    onlyLooks: "The words are the same. The formatting or a link is different.",
    addressLookalike: "The new address has letters that look like others.",
    wordsLookalike: "The new text has letters that look like others.",
    otherFile: "This is another file with the same name.",
    nothingHere: "Nothing",
    itemIs: {
      new: (item: string) => `New: ${item}`,
      gone: (item: string) => `Gone: ${item}`,
      moved: (item: string, from: number, to: number) =>
        from === to ? `Moved: ${item}` : `Moved from place ${from} to ${to}: ${item}`,
      changed: (item: string) => `Changed: ${item}`,
    },
    putBack: "Put back",
    discard: "Discard changes…",
    discardTitle: "Discard what changed since it went online?",
    discardWhy: "The draft says what visitors see again. You can bring back what you discard.",
    discardKeeps: (languages: readonly string[]) =>
      `The draft in ${new Intl.ListFormat("en").format(languages)} stays, because that isn't online.`,
    discardConfirm: "Discard changes",
    isDiscarded: "Your changes are discarded",
    undo: "Undo",

    byCode: "the website's code",
    before: "Then",
    isBack: "It's back as a draft",

    visitorsSee: "Visitors see this language.",
    visitorsDont: (language: string) => `Visitors don't see ${language} yet.`,
    draftDiffers: "The draft has changes they don't see.",
    goesOnlineAt: (moment: string) => `Goes online ${moment}.`,
    goesOnlineAsPlanned: (moment: string) => `Goes online ${moment}, as it was when planned.`,
    history: "History",
    seePlanned: "See what goes online",
    seePlannedText: "See the planned text",
    seeSince: "See what changed since",

    writeIn: "The language you write in",
    showOther: "Show another language",
    show: (language: string) => `Show ${language} too`,
    hide: (language: string) => `Hide ${language}`,
    copyOver: "Copy this over",
    copiedUnseen: "It has an amount that your role doesn't show. That came along as it is.",
    nothingIn: (language: string) => `Nothing in ${language} yet`,
    missingIn: (language: string) => `Missing in ${language}`,
    missing: "Still missing",
    leftOut: "Other pages change too",
    moveAlong: (count: number) =>
      count === 1
        ? "1 page below this one moves along."
        : `${count} pages below this one move along.`,

    page: "The page",
    previewLanguage: (language: string) =>
      `This page declares a different language (${language}). Check the translation before publishing.`,
    pressToChange: "Press a text or a picture on the page to change it.",
    onPhone: "As on a phone",
    onComputer: "As on a computer",
    showLarge: "Show it large",
    showSmall: "Back to writing",
    pageEmpty: "The page shows here as soon as nothing is missing.",
    pageNotNow: "The draft doesn't show on its page while you see Studio with another role.",
    leavesOut: "The page leaves out what isn't finished.",
    isOlder: "The page shows an earlier draft until nothing is missing.",

    sharing: "In search results and shared links",
    sharingWhy: "This is how it looks when somebody finds the page or sends it to a friend.",
    sharedLink: "How a shared link looks",
    title: "Title",
    description: "Description",
    picture: "Picture",
    oldAddresses: (count: number) =>
      count === 1 ? "One old address leads here" : `${count} old addresses lead here`,
    oldAddressesWhy:
      "Links to these keep working. Let go of one only if another page needs its address.",
    letGo: "Let it go",
  },
  fr: {
    untitled: "Sans titre",
    newIn: (list) => `Nouveau dans ${list}`,
    saving: "Enregistrement…",
    notSaved: "Pas encore enregistré",
    saved: "Enregistré",
    keptWhy:
      "Votre équipe voit ce que vous changez ici. Les visiteurs le voient quand vous le publiez.",
    isDeleted: "Quelqu'un a supprimé ceci",
    isDeletedWhy:
      "Ce que vous avez écrit est toujours là. Rétablissez la page pour l'enregistrer, ou copiez-le.",
    isDeletedCopy: "Ce que vous avez écrit est toujours là, vous pouvez donc le copier.",
    bringItBack: "Rétablir",
    somebody: "Quelqu'un",
    steps: {
      publish: (name) => `${name} a publié ceci depuis que vous l'avez ouvert`,
      unpublish: (name) => `${name} a retiré ceci du site depuis que vous l'avez ouvert`,
      schedule: (name) => `${name} a prévu la mise en ligne depuis que vous l'avez ouvert`,
      unschedule: (name) =>
        `${name} a annulé la mise en ligne prévue depuis que vous l'avez ouvert`,
      replace_picture: (name) => `${name} a remplacé une image ici depuis que vous l'avez ouvert`,
      replace_file: (name) => `${name} a remplacé un fichier ici depuis que vous l'avez ouvert`,
      change_picture: (name) =>
        `${name} a modifié le nom, le point ou la description d'une image ici depuis que vous l'avez ouvert`,
      change_file: (name) => `${name} a renommé un fichier ici depuis que vous l'avez ouvert`,
    },
    byTime: {
      due: "La mise en ligne prévue a eu lieu depuis que vous l'avez ouvert",
      over: "Ceci a été retiré du site comme prévu depuis que vous l'avez ouvert",
    },
    gotIt: "OK",
    news: (name) => `${name} a modifié ceci depuis que vous l'avez ouvert`,
    newsWhy: "Regardez-le avant de publier.",
    seeNews: "Voir les changements",
    newsTitle: (name) => `Ce que ${name} a changé`,
    newsLook: "C'est déjà dans le brouillon. Rétablissez ce qui ne doit pas rester.",
    failed: "L'enregistrement a échoué",
    failedWhy: "Ce que vous avez écrit est toujours là.",
    retry: "Réessayer",

    openPage: "Ouvrir la page",
    more: "Plus tard, versions et autres",

    publish: "Publier",
    publishIn: (languages) =>
      `Publier en ${new Intl.ListFormat("fr").format(languages.map(inside))}`,
    publishTitle: (title) => `Publier « ${title} » ?`,
    publishWhy: "Les visiteurs le voient aussitôt.",
    isOnline: "C'est en ligne",
    savedBy: (moment, name) => `Le brouillon enregistré ${moment}, par ${name}`,
    nothingDone: "Rien n'est parti. Regardez les changements, puis décidez à nouveau.",
    movedOn: "Quelqu'un a modifié l'état de ceci pendant que la question était ouverte",
    movedOnWhy: "Le texte est le même. Confirmez à nouveau si vous le voulez toujours.",
    later: "Publier plus tard…",
    laterTitle: (title) => `Publier « ${title} » plus tard`,
    laterWhy:
      "La mise en ligne se fait seule, avec le contenu de maintenant. Ce qui change ensuite n'y est pas.",
    when: "Jour et heure",
    whenPast: "Choisissez un moment à venir.",
    publishAt: (moment) => `Publier : ${moment}`,
    languages: "Langues",
    standing: {
      draft: (language) => `${language}, pas encore en ligne`,
      changed: (language) => `${language}, en ligne avec des modifications`,
      published: (language) => language,
    },
    isPlanned: (moment) => `Mise en ligne : ${moment}`,
    goesOnline: (moment, languages) =>
      languages.length
        ? `Mise en ligne en ${new Intl.ListFormat("fr").format(languages.map(inside))} : ${moment}`
        : `Mise en ligne : ${moment}`,
    goesOnlineOld: (moment, languages) =>
      languages.length
        ? `Mise en ligne en ${new Intl.ListFormat("fr").format(languages.map(inside))} sans les derniers changements : ${moment}`
        : `Mise en ligne sans les derniers changements : ${moment}`,
    oldPlanWhy: "La mise en ligne se fait avec le contenu du moment où elle a été prévue.",
    takeAlong: "Les inclure",
    takeAlongTitle: "Remplacer le texte prévu ?",
    takeAlongWhy: (languages, moment) =>
      languages.length
        ? `Le brouillon de maintenant sera mis en ligne en ${new Intl.ListFormat("fr").format(languages.map(inside))} : ${moment}`
        : `Le brouillon de maintenant sera mis en ligne : ${moment}`,
    isTakenAlong: "Les derniers changements seront aussi mis en ligne",
    dontPublish: "Ne pas publier",
    staysDraft: "Cela reste un brouillon",
    wasStopped: "La mise en ligne prévue a échoué",
    unfinished: (count) =>
      count === 1
        ? "Il manque une chose avant la mise en ligne."
        : `Il manque ${count} choses avant la mise en ligne.`,

    askReview: "Demander une relecture",
    askReviewTitle: (title) => `Demander une relecture de « ${title} » ?`,
    askReviewWhy:
      "Les personnes qui peuvent publier le voient à l'accueil. Les visiteurs ne voient rien de nouveau avant la publication.",
    isAsked: "Les personnes qui peuvent publier le voient maintenant à l'accueil",
    asks: (name) => `${name} demande une relecture`,
    asksIn: (languages) =>
      `Publiez en ${new Intl.ListFormat("fr").format(languages.map(inside))}, ou renvoyez le texte en disant ce qui doit changer.`,
    asksToPublish: "Publiez, ou renvoyez le texte en disant ce qui doit changer.",
    changedSinceAsked: "Le brouillon a changé depuis.",
    changedAfterReview: (name) => `Le brouillon a changé depuis la demande de relecture de ${name}`,
    sharedToo: (languages) =>
      `Ce que toutes les langues partagent change aussi en ${new Intl.ListFormat("fr").format(languages.map(inside))}.`,
    hasPlan: (languages, moment) =>
      languages.length
        ? `Mise en ligne prévue en ${new Intl.ListFormat("fr").format(languages.map(inside))} : ${moment}`
        : `Mise en ligne prévue : ${moment}`,
    planEnds: (languages) =>
      `Elle est annulée en ${new Intl.ListFormat("fr").format(languages.map(inside))}.`,
    planMoves: (moment) => `Elle se fait plutôt : ${moment}.`,
    planTakesDraft: "Le brouillon de maintenant sera en ligne, et non le texte prévu.",
    agreesToReplace: (languages) =>
      `Remplacer la mise en ligne prévue en ${new Intl.ListFormat("fr").format(languages.map(inside))}`,
    agreeFirst: "Acceptez-le d'abord, ou annulez pour garder ce qui est prévu.",
    planUndoes: (languages, moment) =>
      `La mise en ligne prévue en ${new Intl.ListFormat("fr").format(languages.map(inside))} annule une partie de ceci : ${moment}`,
    planUndoesWhy: (names) =>
      `Elle a un texte précédent pour ce que toutes les langues partagent : ${new Intl.ListFormat("fr").format(names)}. Pour garder le nouveau, vérifiez ensuite ce brouillon et prévoyez-le à nouveau.`,
    planShares: (names, languages) =>
      `Cela change aussi ${new Intl.ListFormat("fr").format(names)} en ${new Intl.ListFormat("fr").format(languages.map(inside))}.`,
    waits: "Ceci attend une personne qui peut le publier",
    waitsWhy: "Vous pouvez continuer à écrire. Elle verra la page telle qu'elle sera alors.",
    withdraw: "Ne plus demander",
    isWithdrawn: "La demande est retirée",
    sendBack: "Renvoyer…",
    sendBackTitle: (name) => `Renvoyer ceci à ${name} ?`,
    sendBackWhy: (name) => `Cela reste un brouillon, et ${name} lit votre mot.`,
    note: "Que faut-il changer ?",
    sendBackConfirm: "Renvoyer",
    isSentBack: (name) => `${name} peut lire votre mot`,
    cameBack: (name) => `${name} vous l'a renvoyé`,

    end: "Retirer plus tard…",
    endTitle: (title) => `Retirer « ${title} » plus tard`,
    endWhy:
      "Les visiteurs ne le voient plus à partir de là, dans aucune langue. Cela reste ici comme brouillon.",
    endAt: (moment) => `Retirer : ${moment}`,
    goesOffline: (moment) => `Sera retiré du site : ${moment}`,
    stay: "Laisser en ligne",
    stays: "Cela reste en ligne",
    date: "Changer la date…",
    dateTitle: (title) => `La date de « ${title} »`,
    dateLabel: "Mise en ligne",
    dateWhy: "Votre site trie selon cette date et peut l'afficher. Rien d'autre ne change.",
    dateConfirm: "Changer la date",
    dateChanged: "La date est changée",
    dateToCome:
      "Choisissez un moment passé. Pour publier à une date à venir, choisissez « Publier plus tard ».",
    takeOffline: "Retirer du site…",
    offlineTitle: "Retirer ceci du site ?",
    offlineWhy: "Les visiteurs ne le voient plus. Cela reste ici comme brouillon.",
    offlinePlan: (moment) => `La mise en ligne était prévue : ${moment}. Elle est annulée aussi.`,
    offlineConfirm: "Retirer du site",
    isOffline: "Ce n'est plus en ligne",
    delete: "Supprimer…",
    deleteTitle: (title) => `Supprimer « ${title} » ?`,
    deleteWhy: "Le site ne le montre plus non plus. Vous pouvez le récupérer pendant 30 jours.",
    deleteConfirm: "Supprimer",
    deleted: (title) => `« ${title} » est supprimé`,
    duplicate: "Dupliquer",
    copyInterrupted: "Copie interrompue",
    copyRetry:
      "Vous pouvez reprendre cette copie. Si vous arrêtez, le brouillon reste dans la liste s'il a été enregistré.",
    copyChanged: "La copie a été modifiée",
    copyChangedWhy:
      "Studio a conservé les modifications. Ouvrez la copie pour vérifier les traductions à terminer.",
    stayHere: "Rester ici",
    openCopy: "Ouvrir la copie",
    stopCopy: "Arrêter la copie",
    isDuplicate: "Voici la copie. Personne ne la voit avant que vous la publiiez.",

    changed: (count) => (count === 1 ? "1 modification" : `${count} modifications`),
    changedTitle: "Modifié depuis la mise en ligne",
    changedWhy: "Les visiteurs voient ce qui est sous « En ligne ».",
    online: "En ligne",
    now: "Maintenant",
    looksSame: "Il y a ici une différence qui ne se voit pas, comme une espace.",
    onlyLooks: "Les mots sont les mêmes. La mise en forme ou un lien est différent.",
    addressLookalike: "La nouvelle adresse a des lettres qui ressemblent à d'autres.",
    wordsLookalike: "Le nouveau texte a des lettres qui ressemblent à d'autres.",
    otherFile: "C'est un autre fichier du même nom.",
    nothingHere: "Rien",
    itemIs: {
      new: (item) => `Nouveau : ${item}`,
      gone: (item) => `Retiré : ${item}`,
      moved: (item, from, to) =>
        from === to
          ? `Déplacé : ${item}`
          : `Déplacé de la place ${from} à la place ${to} : ${item}`,
      changed: (item) => `Modifié : ${item}`,
    },
    putBack: "Rétablir",
    discard: "Abandonner les modifications…",
    discardTitle: "Abandonner ce qui a changé depuis la mise en ligne ?",
    discardWhy:
      "Le brouillon redevient ce que les visiteurs voient. Vous pouvez récupérer ce que vous abandonnez.",
    discardKeeps: (languages) =>
      `Le brouillon en ${new Intl.ListFormat("fr").format(languages.map(inside))} reste, car il n'est pas en ligne.`,
    discardConfirm: "Abandonner",
    isDiscarded: "Vos modifications sont abandonnées",
    undo: "Annuler",

    byCode: "le code du site",
    before: "Avant",
    isBack: "C'est de retour, en brouillon",

    visitorsSee: "Les visiteurs voient cette langue.",
    visitorsDont: (language) => `Les visiteurs ne voient pas encore ${inside(language)}.`,
    draftDiffers: "Le brouillon a des changements qu'ils ne voient pas.",
    goesOnlineAt: (moment) => `Mise en ligne : ${moment}.`,
    goesOnlineAsPlanned: (moment) =>
      `Mise en ligne : ${moment}, avec le contenu du moment où elle a été prévue.`,
    history: "Historique",
    seePlanned: "Voir ce qui sera en ligne",
    seePlannedText: "Voir le texte prévu",
    seeSince: "Voir ce qui a changé depuis",

    writeIn: "La langue dans laquelle vous écrivez",
    showOther: "Afficher une autre langue",
    show: (language) => `Afficher aussi : ${inside(language)}`,
    hide: (language) => `Masquer : ${inside(language)}`,
    copyOver: "Copier ici",
    copiedUnseen: "Il y a un montant que votre rôle ne montre pas. Il est venu avec, tel quel.",
    nothingIn: (language) => `Encore rien en ${inside(language)}`,
    missingIn: (language) => `Manque en ${inside(language)}`,
    missing: "Il manque encore",
    leftOut: "D'autres pages changent aussi",
    moveAlong: (count) =>
      count === 1 ? "1 page en dessous suit." : `${count} pages en dessous suivent.`,

    page: "La page",
    previewLanguage: (language) =>
      `La page indique une autre langue (${language}). Vérifiez la traduction avant de publier.`,
    pressToChange: "Appuyez sur un texte ou une image de la page pour le modifier.",
    onPhone: "Comme sur un téléphone",
    onComputer: "Comme sur un ordinateur",
    showLarge: "Afficher en grand",
    showSmall: "Revenir au texte",
    pageEmpty: "La page s'affiche ici dès qu'il ne manque plus rien.",
    pageNotNow:
      "Le brouillon ne s'affiche pas sur sa page tant que vous voyez Studio avec un autre rôle.",
    leavesOut: "La page laisse de côté ce qui n'est pas terminé.",
    isOlder: "La page montre un brouillon plus ancien tant qu'il manque quelque chose.",

    sharing: "Dans les résultats de recherche et les liens partagés",
    sharingWhy: "Voici l'aspect de la page quand quelqu'un la trouve ou l'envoie à un ami.",
    sharedLink: "L'aspect d'un lien partagé",
    title: "Titre",
    description: "Description",
    picture: "Image",
    oldAddresses: (count) =>
      count === 1 ? "Une ancienne adresse mène ici" : `${count} anciennes adresses mènent ici`,
    oldAddressesWhy:
      "Les liens vers celles-ci continuent de fonctionner. Libérez-en une seulement si une autre page a besoin de cette adresse.",
    letGo: "Libérer",
  },
});

export type EditorWords = (typeof words)["en"];
