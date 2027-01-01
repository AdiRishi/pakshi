import type { UiTexts } from "./en.ts";

const write = (count: number) => count.toLocaleString("fr");
const inFrench = new Intl.ListFormat("fr");
const some = (names: readonly string[]) =>
  inFrench.format(
    names.length > 3 ? [...names.slice(0, 2), `${write(names.length - 2)} autres`] : names,
  );

export const french: UiTexts = {
  working: "En cours",
  loading: "Chargement",
  cancel: "Annuler",
  close: "Fermer",
  tryAgain: "Réessayer",
  failed: "Le chargement a échoué",
  copied: "Copié",
  messages: "Messages",
  moreActions: "Autres actions",
  leave: {
    question: "Quitter sans enregistrer ?",
    consequence: "Ce que vous avez saisi ici sera perdu.",
    confirm: "Quitter",
  },
  results: (change) => {
    if (change.type === "removed") return `${change.label} retiré`;
    if (change.loading) return "Recherche en cours";
    if (change.count === 0) return "Aucun résultat";
    return change.count === 1 ? "1 résultat" : `${write(change.count)} résultats`;
  },
  shell: { menu: "Menu", skip: "Aller au contenu" },
  editor: {
    preview: "Aperçu",
    hidePreview: "Masquer l'aperçu",
    write: "Écrire",
    divider: "Largeur des champs",
  },
  palette: {
    open: "Rechercher",
    search: "Trouver par un nom ou un numéro",
    failed: (parts) => `Pakshi n'a pas pu chercher dans : ${parts}. Réessayez dans un moment.`,
  },
  form: {
    putIn: "Insérer",
    putInto: (field) => `Insérer dans ${field}`,
    missing: "Ce champ est obligatoire.",
    choose: "Choisir",
    save: "Enregistrer",
    saved: "Enregistré",
    saveBar: "Enregistrer cette page",
    discard: "Abandonner",
    hasChanges: "Vos modifications ne sont pas enregistrées.",
    changedByOthers: "La valeur enregistrée a changé. Enregistrez pour garder votre modification.",
    takeTheirs: "Utiliser la valeur enregistrée",
    showPassword: "Afficher le mot de passe",
    more: (label) => `${label} : un de plus`,
    less: (label) => `${label} : un de moins`,
    notNumber: (example) =>
      `Écrivez un nombre sans signe entre les milliers, par exemple ${example}.`,
    wholeNumber: "Écrivez un nombre entier.",
    tooPrecise: (most) => `Au plus ${most} ${most === 1 ? "décimale" : "décimales"}.`,
    atLeast: (value) => `Au moins ${value}.`,
    atMost: (value) => `Au plus ${value}.`,
    tooLong: (extra) =>
      `Ce texte a ${write(extra)} ${extra === 1 ? "caractère" : "caractères"} de trop.`,
  },
  date: {
    calendar: "Calendrier",
    choose: (label) => `Choisir dans un calendrier : ${label}`,
    previousMonth: "Mois précédent",
    nextMonth: "Mois suivant",
    from: (label) => `${label} : premier jour`,
    until: (label) => `${label} : dernier jour`,
    dayOf: (label) => `${label} : jour`,
    timeOf: (label) => `${label} : heure`,
    unreadable: "Vous ne pouvez pas choisir ce jour.",
    timeMissing: "Ajoutez une heure.",
    skipped: "Cette heure n’existe pas ce jour-là. Choisissez une autre heure.",
    offset: (label) => `${label}: Décalage UTC`,
    dayMissing: "Ajoutez un jour.",
    empty: "Vide",
  },
  phone: {
    country: "Indicatif du pays",
    unreadable: "Ce numéro est trop court ou trop long pour son pays.",
  },
  address: {
    country: "Pays",
  },
  pick: {
    search: "Rechercher",
    open: (label) => `Afficher la liste : ${label}`,
    searching: "Recherche en cours…",
    nothing: "Aucun résultat",
    failed: "La recherche a échoué. Réessayez.",
    create: (text) => `Ajouter « ${text} »`,
    remove: (label) => `Retirer ${label}`,
  },
  sort: {
    move: (label) => `Déplacer ${label}`,
    up: "Monter",
    down: "Descendre",
    first: "Placer au début",
    last: "Placer à la fin",
    moved: ({ type, label, position, total }) =>
      ({
        grab: `${label} sélectionné. Déplacez-le avec les flèches et posez-le avec la barre d'espace.`,
        move: `${label}, position ${position} sur ${total}`,
        drop: `${label} posé à la position ${position} sur ${total}`,
        cancel: `${label} est revenu à la position ${position} sur ${total}`,
      })[type],
  },
  table: {
    views: "Listes",
    saveView: "Garder cette liste",
    saveViewHint:
      "Garde la recherche, les filtres, l'ordre et les colonnes sous un nom. Toute votre équipe la voit.",
    saveViewConfirm: "Garder la liste",
    viewName: "Nom",
    countView: "Afficher leur nombre à côté du nom",
    viewSaved: "Liste gardée",
    resetView: "Réinitialiser",
    renameView: "Nom et nombre de cette liste",
    replaceView: "Enregistrer les changements de cette liste",
    viewActions: (name) => `Actions pour la liste ${name}`,
    deleteView: "Supprimer cette liste",
    deleteViewQuestion: (name) => `Supprimer la liste « ${name} » ?`,
    deleteViewConsequence:
      "Elle disparaît pour toutes les personnes qui l'utilisent. Ce qu'elle montre reste.",
    deleteViewConfirm: "La supprimer",
    filter: "Filtrer",
    all: "Tout",
    otherDays: "D'autres jours…",
    choiceOf: (list) => `${list} : lequel`,
    removeFilter: (filter) => `Retirer le filtre ${filter}`,
    from: (label) => `${label} à partir de`,
    to: (label) => `${label} jusqu'à`,
    atLeast: (value) => `à partir de ${value}`,
    atMost: (value) => `jusqu'à ${value}`,
    sortBy: "Trier par",
    direction: "Sens",
    ascending: "Le plus petit ou le plus ancien d'abord",
    descending: "Le plus grand ou le plus récent d'abord",
    columns: "Colonnes",
    hiddenColumns: "Masquées",
    select: (name) => `Sélectionner ${name}`,
    selectPage: "Sélectionner toute la page",
    selectedRows: "Lignes sélectionnées",
    selected: (count) => `${write(count)} ${count > 1 ? "sélectionnés" : "sélectionné"}`,
    selectMatching: (count) => `Sélectionner les ${write(count)}`,
    toActions: "Aller à ce que vous pouvez en faire",
    atMostAtOnce: (most) =>
      `${write(most)} à la fois au maximum. Réduisez la liste avec un filtre.`,
    clearSelection: "Effacer",
    actionsFor: (name) => `Actions pour ${name}`,
    count: (shown, total) =>
      shown === total ? write(total) : `${write(shown)} sur ${write(total)}`,
    pages: (label) => `Pages : ${label}`,
    previousPage: "Précédent",
    nextPage: "Suivant",
    nothingFound: "Aucun résultat",
    nothingFoundHint: "Rien ne correspond à cette recherche et à ces filtres.",
    showAll: "Tout afficher",
  },
  board: {
    hint: "Carte que vous pouvez déplacer. Appuyez sur la barre d'espace pour la prendre et sur Entrée pour l'ouvrir.",
    moved: ({ type, label, list, position, total }) =>
      ({
        grab: `${label} sélectionné. Déplacez-le avec les flèches et posez-le avec la barre d'espace.`,
        move: `${label}, ${list}, position ${position} sur ${total}`,
        drop: `${label} posé dans ${list}, position ${position} sur ${total}`,
        cancel: `${label} est revenu dans ${list}`,
      })[type],
  },
  calendar: {
    show: "Afficher",
    week: "Semaine",
    month: "Mois",
    today: "Aujourd'hui",
    previous: { week: "Semaine précédente", month: "Mois précédent" },
    next: { week: "Semaine suivante", month: "Mois suivant" },
    add: "Ajouter",
    newEvent: "Nouveau",
    nothing: "Rien de prévu",
    goesOn: "suite",
    more: (count) => `${write(count)} de plus`,
    between: (start, end) => `de ${start} à ${end}`,
    hint: "Rendez-vous que vous pouvez déplacer. Appuyez sur la barre d'espace pour le prendre et sur Entrée pour l'ouvrir.",
    overDays: "Sur plusieurs jours",
    moved: ({ type, label }) =>
      ({
        grab: `${label} sélectionné. Déplacez-le avec les flèches, posez-le avec la barre d'espace ou remettez-le à sa place avec Échap.`,
        move: label,
        drop: `Déplacé : ${label}`,
        cancel: `Remis à sa place : ${label}`,
      })[type],
  },
  chart: {
    noData: "Aucune donnée",
    keys: "Utilisez les flèches pour lire les points un par un. Affichez les chiffres pour les lire dans un tableau.",
    showTable: "Afficher les chiffres",
    showChart: "Afficher le graphique",
    more: "de plus",
    less: "de moins",
    same: "Sans changement",
  },
  media: {
    choose: "Choisir des fichiers",
    chooseOne: "Choisir un fichier",
    drop: "ou déposez-les ici",
    dropOne: "ou déposez-le ici",
    library: "Choisir dans la médiathèque",
    search: "Rechercher dans la médiathèque",
    more: "Afficher plus",
    focusAt: (label, left, top) =>
      `${label} : ${left} % depuis la gauche, ${top} % depuis le haut. Déplacez-le avec les flèches.`,
    pick: (count) => (count > 1 ? `Utiliser ${write(count)} fichiers` : "Utiliser ce fichier"),
    chosen: (count, most) => `${write(count)} sur ${write(most)} au plus`,
    remove: (name) => `Retirer ${name}`,
    atMost: (count) => `Jusqu'à ${write(count)} fichiers.`,
    full: (names, most) =>
      `${some(names)} ${names.length === 1 ? "est" : "sont"} de trop. Il y a de la place pour ${write(most)}.`,
    refused: (names) =>
      names.length === 1
        ? `${some(names)} est trop volumineux ou n'est pas un type de fichier accepté ici.`
        : `${some(names)} sont trop volumineux ou ne sont pas des types de fichiers acceptés ici.`,
    uploading: (name) => `Envoi de ${name}`,
    added: (count) => (count === 1 ? "1 fichier ajouté" : `${write(count)} fichiers ajoutés`),
  },
};
