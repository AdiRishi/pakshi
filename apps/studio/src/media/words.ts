import { inside } from "../content/list-words.ts";
import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    media: "Pictures and files",
    all: "All",
    unused: "Not used",
    isUnused: "Not used",
    unusedNone: "Everything here is in use",
    unusedNoneWhy: "What no page needs shows up here, so that you can delete it.",
    undescribed: "Without a description",
    lacksWords: "No description",
    undescribedNone: "Every picture has a description",
    undescribedNoneWhy: "People who can't see a picture hear what it shows.",
    search: "Search by name or description",
    kind: "Kind",
    kinds: { picture: "Pictures", recording: "Audio and video", document: "Documents" },
    size: "Size",
    added: "Added",
    takes: (files: string, count: number, size: string) =>
      count === 1 ? `1 file, ${size}` : `${files} files, ${size}`,
    none: "No pictures or files yet",
    noneWhy: "What somebody puts on a page is here too. Files of customers and orders aren't.",
    kindNone: "No files of this kind yet",

    add: "Add files",
    addFiles: "Files",
    addWhy: "Anyone who has the link to a file here can open it, also before a page shows it.",
    addSome: (count: number) => (count > 1 ? `Add ${count} files` : "Add"),
    isAdded: (count: number) => (count === 1 ? "1 file is added" : `${count} files are added`),
    delete: "Delete…",
    deleteTitle: (name: string) => `Delete “${name}”?`,
    deleteSome: (count: number) => (count === 1 ? "Delete 1 file?" : `Delete ${count} files?`),
    deleteWhy: (count: number): string =>
      count === 1 ? "It is gone for good." : "They are gone for good.",
    deleteVersions: "Earlier versions of pages lose this too.",
    deleteConfirm: "Delete",
    isDeleted: (count: number) =>
      count === 1 ? "1 file is deleted" : `${count} files are deleted`,

    open: "Open the file",
    file: "The file",
    name: "Name",
    describe: "What it shows",
    describeIn: (language: string) => `What it shows, in ${language}`,
    describeWhy:
      "People who can't see the picture hear this, on every page that doesn't say it otherwise.",
    focus: "Point to keep in view",
    focusWhy: "Press on the picture. Where a page cuts it, this point stays visible.",
    addedAt: (moment: string) => `added ${moment}`,
    facts: (width: number, height: number) => `${width} × ${height}`,
    uses: (count: number) => (count === 1 ? "Used on 1 page" : `Used on ${count} pages`),
    changesAll: "A replacement shows there at once.",
    deleteFirst: "To delete the file, take it off every page first.",
    changesOn: (count: number) =>
      count === 1 ? "What changes: 1 page" : `What changes: ${count} pages`,
    access: "Who can open it",
    accessWhy: "Anyone who has the link, also before a page with it is online.",
    usedNowhere: "No page uses it",
    usedNowhereWhy: "You can delete it, or put it on a page.",
    hidden: (count: number) =>
      count === 1
        ? "A page that your role doesn't show."
        : `${count} pages that your role doesn't show.`,
    isHeld: "Something beside the website uses it too, such as an order. So nobody can replace it.",
    needsPublish:
      "Visitors see it, or soon could. Only somebody who may publish those pages can change it.",
    untitled: "Untitled",
    states: {
      online: "Online",
      planned: "Planned",
      draft: "In a draft",
      deleted: "Deleted, can come back",
    },

    replace: "Replace everywhere…",
    replaceTitle: (name: string) => `Replace “${name}” everywhere`,
    replaceWhy: "Every page that uses it shows the new one at once.",
    linksToo: "Anyone with a link to the old file gets the new one.",
    newFile: "The new file",
    before: "Before",
    now: "New",
    replaceOn: (count: number) =>
      count === 0
        ? "Replace it"
        : count === 1
          ? "Replace it on 1 page"
          : `Replace it on ${count} pages`,
    versionsToo: "Earlier versions show the new one too.",
    subtitlesGo: "Its subtitles go with it, because they are of the old recording.",
    otherProportions:
      "The new picture has another shape. Where a page cuts it, look at the result.",
    stillTrue: "Is this still true for the new picture?",
    describeNew: "What does the new picture show?",
    pagesFollow: (count: number) =>
      count === 1 ? "1 page shows this description." : `${count} pages show this description.`,
    pagesSay:
      "Pages with words of their own keep them. You find those below, and can change them there.",
    isReplaced: "The new one is in its place",
    former: (count: number): string => (count === 1 ? "Former file" : "Former files"),
    formerWhy: "Old links open the current file. You can still bring back a former file.",
    until: (day: string) => `Can come back until ${day}`,
    bringBack: "Bring it back",
    bringBackTitle: (name: string) => `Bring “${name}” back?`,
    bringBackWhy: "Every page that uses this file shows the former one again at once.",
    isBack: "The former one is back",
  },
  fr: {
    media: "Images et fichiers",
    all: "Tous",
    unused: "Non utilisés",
    isUnused: "Non utilisé",
    unusedNone: "Tout est utilisé ici",
    unusedNoneWhy:
      "Ce dont aucune page n'a besoin apparaît ici, pour que vous puissiez le supprimer.",
    undescribed: "Sans description",
    lacksWords: "Sans description",
    undescribedNone: "Chaque image a une description",
    undescribedNoneWhy: "Les personnes qui ne voient pas une image entendent ce qu'elle montre.",
    search: "Rechercher par nom ou description",
    kind: "Type",
    kinds: { picture: "Images", recording: "Audio et vidéo", document: "Documents" },
    size: "Taille",
    added: "Ajouté",
    takes: (files, count, size) =>
      count === 1 ? `1 fichier, ${size}` : `${files} fichiers, ${size}`,
    none: "Encore aucune image ni aucun fichier",
    noneWhy:
      "Ce qui se trouve sur une page est aussi ici. Les fichiers des clients et des commandes n'y sont pas.",
    kindNone: "Encore aucun fichier de ce type",

    add: "Ajouter des fichiers",
    addFiles: "Fichiers",
    addWhy:
      "Toute personne qui a le lien d'un fichier d'ici peut l'ouvrir, même avant qu'une page le montre.",
    addSome: (count) => (count > 1 ? `Ajouter ${count} fichiers` : "Ajouter"),
    isAdded: (count) => (count === 1 ? "1 fichier est ajouté" : `${count} fichiers sont ajoutés`),
    delete: "Supprimer…",
    deleteTitle: (name) => `Supprimer « ${name} » ?`,
    deleteSome: (count) =>
      count === 1 ? "Supprimer 1 fichier ?" : `Supprimer ${count} fichiers ?`,
    deleteWhy: () => "La suppression est définitive.",
    deleteVersions: "Les versions précédentes des pages perdent cela aussi.",
    deleteConfirm: "Supprimer",
    isDeleted: (count) =>
      count === 1 ? "1 fichier est supprimé" : `${count} fichiers sont supprimés`,

    open: "Ouvrir le fichier",
    file: "Le fichier",
    name: "Nom",
    describe: "Ce que montre l'image",
    describeIn: (language) => `Ce que montre l'image, en ${inside(language)}`,
    describeWhy:
      "Les personnes qui ne voient pas l'image l'entendent, sur chaque page qui ne le dit pas autrement.",
    focus: "Point à garder visible",
    focusWhy: "Appuyez sur l'image. Quand une page la recadre, ce point reste visible.",
    addedAt: (moment) => `ajouté ${moment}`,
    facts: (width, height) => `${width} × ${height}`,
    uses: (count) => (count === 1 ? "Utilisé sur 1 page" : `Utilisé sur ${count} pages`),
    changesAll: "Un remplacement y apparaît aussitôt.",
    deleteFirst: "Pour supprimer le fichier, retirez-le d'abord de chaque page.",
    changesOn: (count) =>
      count === 1 ? "Ce qui change : 1 page" : `Ce qui change : ${count} pages`,
    access: "Qui peut l'ouvrir",
    accessWhy: "Toute personne qui a le lien, même avant qu'une page avec lui soit en ligne.",
    usedNowhere: "Aucune page ne l'utilise",
    usedNowhereWhy: "Vous pouvez le supprimer, ou le mettre sur une page.",
    hidden: (count) =>
      count === 1
        ? "Une page que votre rôle ne montre pas."
        : `${count} pages que votre rôle ne montre pas.`,
    isHeld:
      "Quelque chose en dehors du site l'utilise aussi, comme une commande. Personne ne peut donc le remplacer.",
    needsPublish:
      "Les visiteurs le voient, ou le pourraient bientôt. Seule une personne qui peut publier ces pages peut le modifier.",
    untitled: "Sans titre",
    states: {
      online: "En ligne",
      planned: "Prévu",
      draft: "Dans un brouillon",
      deleted: "Supprimé, peut revenir",
    },

    replace: "Remplacer partout…",
    replaceTitle: (name) => `Remplacer « ${name} » partout`,
    replaceWhy: "Chaque page qui l'utilise montre aussitôt le nouveau.",
    linksToo: "Toute personne qui a un lien vers l'ancien fichier obtient le nouveau.",
    newFile: "Le nouveau fichier",
    before: "Avant",
    now: "Nouveau",
    replaceOn: (count) =>
      count === 0
        ? "Le remplacer"
        : count === 1
          ? "Le remplacer sur 1 page"
          : `Le remplacer sur ${count} pages`,
    versionsToo: "Les versions précédentes montrent aussi le nouveau.",
    subtitlesGo: "Ses sous-titres partent avec lui, car ils sont ceux de l'ancien enregistrement.",
    otherProportions:
      "La nouvelle image a une autre forme. Là où une page la recadre, regardez le résultat.",
    stillTrue: "Est-ce encore vrai pour la nouvelle image ?",
    describeNew: "Que montre la nouvelle image ?",
    pagesFollow: (count) =>
      count === 1
        ? "1 page montre cette description."
        : `${count} pages montrent cette description.`,
    pagesSay:
      "Les pages qui ont leurs propres mots les gardent. Vous les trouvez ci-dessous, et pouvez les y modifier.",
    isReplaced: "Le nouveau est à sa place",
    former: (count) => (count === 1 ? "Ancien fichier" : "Anciens fichiers"),
    formerWhy:
      "Les anciens liens ouvrent le fichier actuel. Vous pouvez encore rétablir un ancien fichier.",
    until: (day) => `Peut revenir jusqu'au ${day}`,
    bringBack: "Le rétablir",
    bringBackTitle: (name) => `Rétablir « ${name} » ?`,
    bringBackWhy: "Chaque page qui utilise ce fichier montre aussitôt de nouveau l'ancien.",
    isBack: "L'ancien est de retour",
  },
});
