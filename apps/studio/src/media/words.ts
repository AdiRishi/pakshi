import { inside } from "../content/list-words.ts";
import { inLanguages } from "../i18n/words.ts";

export const words = inLanguages({
  en: {
    media: "Pictures and files",
    all: "All",
    unused: "Not used",
    unusedNone: "Everything here is in use",
    unusedNoneWhy: "What no page needs shows up here, so that you can delete it.",
    undescribed: "Without a description",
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

    add: "Add files",
    addFiles: "Files",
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
    name: "Name",
    describe: "What it shows",
    describeIn: (language: string) => `What it shows, in ${language}`,
    describeWhy:
      "People who can't see the picture hear this. A page that gets it can say it otherwise.",
    focus: "Point to keep in view",
    focusWhy: "Press on the picture. Where a page cuts it, this point stays visible.",
    addedAt: (moment: string) => `added ${moment}`,
    facts: (width: number, height: number) => `${width} × ${height}`,
    uses: (count: number) => (count === 1 ? "Used on 1 page" : `Used on ${count} pages`),
    usedNowhere: "No page uses it",
    usedNowhereWhy: "You can delete it, or put it on a page.",
    hidden: (count: number) =>
      count === 1 ? "1 more that you can't open." : `${count} more that you can't open.`,
    isHeld: "Something beside the website uses it too, such as an order. So nobody can replace it.",
    needsPublish: "Visitors see it, or soon could, so somebody who may publish can replace it.",
    untitled: "Untitled",
    states: {
      online: "Online",
      planned: "Planned",
      draft: "In a draft",
      deleted: "Deleted, and can come back",
    },

    replace: "Replace everywhere…",
    replaceTitle: (name: string) => `Replace “${name}” everywhere`,
    replaceWhy: "Every page that uses it shows the new one at once.",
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
    otherProportions:
      "The new picture has another shape. Where a page cuts it, look at the result.",
    stillTrue: "Is this still true for the new picture?",
    pagesSay: "Pages describe it like this. Change it there if it isn't true any more.",
    isReplaced: "The new one is in its place",
    former: "Former file",
    formerWhy: (name: string, until: string) =>
      `“${name}” can come back until ${until}. Links to it work until then.`,
    bringBack: "Bring the former one back",
    bringBackWhy: "Every page that uses it shows the former one again at once.",
    bringBackConfirm: "Bring it back",
    isBack: "The former one is back",
  },
  fr: {
    media: "Images et fichiers",
    all: "Tous",
    unused: "Non utilisés",
    unusedNone: "Tout est utilisé ici",
    unusedNoneWhy:
      "Ce dont aucune page n'a besoin apparaît ici, pour que vous puissiez le supprimer.",
    undescribed: "Sans description",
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

    add: "Ajouter des fichiers",
    addFiles: "Fichiers",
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
    name: "Nom",
    describe: "Ce que montre l'image",
    describeIn: (language) => `Ce que montre l'image, en ${inside(language)}`,
    describeWhy:
      "Les personnes qui ne voient pas l'image l'entendent. Une page qui la reçoit peut le dire autrement.",
    focus: "Point à garder visible",
    focusWhy: "Appuyez sur l'image. Quand une page la recadre, ce point reste visible.",
    addedAt: (moment) => `ajouté ${moment}`,
    facts: (width, height) => `${width} × ${height}`,
    uses: (count) => (count === 1 ? "Utilisé sur 1 page" : `Utilisé sur ${count} pages`),
    usedNowhere: "Aucune page ne l'utilise",
    usedNowhereWhy: "Vous pouvez le supprimer, ou le mettre sur une page.",
    hidden: (count) =>
      count === 1
        ? "1 autre que vous ne pouvez pas ouvrir."
        : `${count} autres que vous ne pouvez pas ouvrir.`,
    isHeld:
      "Quelque chose en dehors du site l'utilise aussi, comme une commande. Personne ne peut donc le remplacer.",
    needsPublish:
      "Les visiteurs le voient, ou le pourraient bientôt. Une personne qui peut publier peut le remplacer.",
    untitled: "Sans titre",
    states: {
      online: "En ligne",
      planned: "Prévu",
      draft: "Dans un brouillon",
      deleted: "Supprimé, et peut revenir",
    },

    replace: "Remplacer partout…",
    replaceTitle: (name) => `Remplacer « ${name} » partout`,
    replaceWhy: "Chaque page qui l'utilise montre aussitôt le nouveau.",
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
    otherProportions:
      "La nouvelle image a une autre forme. Là où une page la recadre, regardez le résultat.",
    stillTrue: "Est-ce encore vrai pour la nouvelle image ?",
    pagesSay: "Les pages la décrivent ainsi. Modifiez-le là si ce n'est plus vrai.",
    isReplaced: "Le nouveau est à sa place",
    former: "Ancien fichier",
    formerWhy: (name, until) =>
      `« ${name} » peut revenir jusqu'au ${until}. Les liens vers lui fonctionnent jusque-là.`,
    bringBack: "Rétablir l'ancien",
    bringBackWhy: "Chaque page qui l'utilise montre aussitôt de nouveau l'ancien.",
    bringBackConfirm: "Le rétablir",
    isBack: "L'ancien est de retour",
  },
});
