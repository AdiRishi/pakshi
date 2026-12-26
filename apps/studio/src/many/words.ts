import { inLanguages } from "../i18n/words.ts";
import { words as ofLists } from "../lists/words.ts";
import type { ManyCall } from "./kept.ts";

type Outcomes = Readonly<Record<ManyCall, (count: number, shown: string, label: string) => string>>;

const are = (what: string) => (count: number, shown: string) =>
  `${shown} ${count === 1 ? "is" : "are"} ${what}`;
const pressed = (_: number, shown: string, label: string) => `“${label}” is done for ${shown}`;
const outcomes: Outcomes = {
  "records.change": are("changed"),
  "records.delete": are("deleted"),
  "records.bring_back": are("back"),
  "records.approve": are("approved"),
  "records.send_back": are("sent back"),
  "records.run_action": pressed,
  "content.publish": are("on your website"),
  "content.unpublish": are("off your website"),
  "content.put_into": are("changed"),
  "content.delete": are("deleted"),
  "content.bring_back": (count, shown) =>
    count === 1 ? "1 is back, as a draft" : `${shown} are back, as drafts`,
  "content.run_action": pressed,
  "accounts.invite": are("invited"),
  "accounts.delete": are("deleted"),
  "groups.join": are("in the group now"),
  "groups.leave": are("out of the group"),
  "access.give": (count, shown) =>
    `${shown} ${count === 1 ? "has" : "have"} access now. Opening it takes an account`,
  "access.end": (count, shown) => `What ${shown} ${count === 1 ? "was" : "were"} given has ended`,
  "money.take_bill_back": are("taken back"),
  "money.stop": (count, shown) => `${shown} ${count === 1 ? "ends" : "end"}`,
};

const sont = (one: string, several: string) => (count: number, shown: string) =>
  count === 1 ? `1 est ${one}` : `${shown} sont ${several}`;
const appuye = (_: number, shown: string, label: string) => `« ${label} » est fait pour ${shown}`;
const issues: Outcomes = {
  "records.change": sont("modifié", "modifiés"),
  "records.delete": sont("supprimé", "supprimés"),
  "records.bring_back": sont("de retour", "de retour"),
  "records.approve": sont("approuvé", "approuvés"),
  "records.send_back": sont("renvoyé", "renvoyés"),
  "records.run_action": appuye,
  "content.publish": sont("sur votre site", "sur votre site"),
  "content.unpublish": sont("hors ligne", "hors ligne"),
  "content.put_into": sont("modifié", "modifiés"),
  "content.delete": sont("supprimé", "supprimés"),
  "content.bring_back": sont("de retour, en brouillon", "de retour, en brouillon"),
  "content.run_action": appuye,
  "accounts.invite": sont("invité", "invités"),
  "accounts.delete": sont("supprimé", "supprimés"),
  "groups.join": sont("dans le groupe maintenant", "dans le groupe maintenant"),
  "groups.leave": sont("hors du groupe", "hors du groupe"),
  "access.give": (count, shown) =>
    `${shown} ${count === 1 ? "a" : "ont"} l'accès maintenant. Il faut un compte pour l'ouvrir`,
  "access.end": (count, shown) =>
    count === 1 ? "L'accès donné à 1 est retiré" : `Les accès donnés à ${shown} sont retirés`,
  "money.take_bill_back": sont("retirée", "retirées"),
  "money.stop": (count, shown) => `${shown} ${count === 1 ? "prend" : "prennent"} fin`,
};

export const words = inLanguages({
  en: {
    outcomes,
    goneForGood: (count: number, shown: string) =>
      `${shown} ${count === 1 ? "is" : "are"} gone for good`,
    underWay: (label: string, count: string, list: string) => `“${label}” for ${count} in ${list}`,
    hasStopped: (what: string) => `${what} has stopped`,
    notBegun: (what: string) => `${what} didn't begin`,
    percent: (what: string, percent: string) => `${what}: ${percent} done.`,
    progress: (done: string, count: string) => `${done} of ${count} are done.`,
    atLeast: (done: string, count: string) => `At least ${done} of ${count} are done.`,
    windowClosed: "The window closed, or you signed out, before the rest.",
    youStopped: "You stopped it. The rest is as it was.",
    needsCode: "It needs a code from your phone.",
    elsewhere: "Another window of yours is at it.",
    stop: "Stop",
    stopsSoon: "Stops after this one.",
    goOn: "Go on",
    leaveRest: "Leave the rest",
    close: "Close",
    stayed: (count: number, shown: string) =>
      count === 1 ? "1 stayed as it was." : `${shown} stayed as they were.`,
    halfway: (count: number, shown: string) =>
      count === 1 ? "1 stopped halfway." : `${shown} stopped halfway.`,
    added: (count: number, shown: string) =>
      count === 1
        ? "1 new one came in meanwhile and stays as it is."
        : `${shown} new ones came in meanwhile and stay as they are.`,
    undo: "Undo",
    because: (message: string) => `: ${message}`,
    unknown: "One that isn't there any more",
    untitled: ofLists.en.untitled,

    pressTitle: (label: string, count: string) => `“${label}” for ${count}?`,
    pressWhy: "It happens to each of them. If one can't take it, you hear which one and why.",
    change: "Change…",
    changeTitle: (count: string) => `Change ${count}`,
    changeWhy: "All of them get the same value here. Everything else in them stays as it is.",
    whichField: "What do you want to change?",
    empty: (field: string) => `Empty ${field}`,
    emptyHint: "Nothing stands there afterwards.",
    emptyTitle: (field: string, count: string) => `Empty ${field} in ${count}?`,
    emptyWhy: "What stands there now is gone, and nobody can bring it back.",
    emptyConfirm: (count: string) => `Empty it in ${count}`,
    changeConfirm: (count: string) => `Change ${count}`,
    changing: (field: string) => `Change ${field}`,
    delete: "Delete",
    deleteTitle: (count: string) => `Delete ${count}?`,
    deleteRecords:
      "You can bring them back for 30 days. Deleting gives no money back. What is in use stays.",
    deleteEntries: "Visitors don't see them any more. You can bring them back for 30 days.",
    deleteConfirm: (count: string) => `Delete ${count}`,
    bringBack: "Bring back",
    erase: "Delete for good",
    eraseTitle: (count: string) => `Delete ${count} for good?`,
    eraseWhy:
      "Their details and files go now, and nobody can bring them back. Payments stay in your books.",
    approve: "Approve",
    approveTitle: (count: string) => `Approve ${count}?`,
    approveWhy: "Everybody can read them on your website, as they are now.",
    approveConfirm: (count: string) => `Approve ${count}`,
    sendBack: "Send back…",
    sendingBack: "Send back",
    sendBackTitle: (count: string) => `Send ${count} back?`,
    sendBackWhy: "All of them get the same note. What everybody reads stays as it is.",
    publish: "Publish",
    publishTitle: (count: string) => `Publish ${count}`,
    publishWhy: "Visitors see them at once, as their drafts are now. What isn't finished stays.",
    publishConfirm: (count: string) => `Publish ${count}`,
    languages: "In these languages",
    leftOut: "Pages in other languages may change too",
    leftOutWhy:
      "A new section or item isn't on a page until its words in that language are online, and the filter “Missing in…” finds those entries. One that somebody took out goes from the pages in all languages.",
    linkTitle: (label: string, count: string) => `${label} of ${count}`,
    linkHow: "What do you want to do?",
    linkIn: "Put them in",
    linkOut: "Take them out",
    linkWhy:
      "Visitors see it at once, if you may publish. One with other changes keeps it in its draft.",
    linkConfirm: (count: string) => `Change ${count}`,
    takeOffline: "Take offline",
    offlineTitle: (count: string) => `Take ${count} offline?`,
    offlineWhy: "Visitors don't see them any more, in any language. The texts stay here as drafts.",
    offlineConfirm: (count: string) => `Take ${count} offline`,
  },
  fr: {
    outcomes: issues,
    goneForGood: (count, shown) =>
      count === 1 ? "1 a disparu pour de bon" : `${shown} ont disparu pour de bon`,
    underWay: (label, count, list) => `« ${label} » pour ${count} dans ${list}`,
    hasStopped: (what) => `${what} s'est arrêté`,
    notBegun: (what) => `${what} n'a pas commencé`,
    percent: (what, percent) => `${what} : fait à ${percent}.`,
    progress: (done, count) => `C'est fait pour ${done} sur ${count}.`,
    atLeast: (done, count) => `C'est fait pour au moins ${done} sur ${count}.`,
    windowClosed: "La fenêtre s'est fermée, ou vous vous êtes déconnecté, avant la fin.",
    youStopped: "Vous l'avez arrêté. Le reste est comme avant.",
    needsCode: "Il faut un code de votre téléphone.",
    elsewhere: "Une autre de vos fenêtres s'en occupe.",
    stop: "Arrêter",
    stopsSoon: "S'arrête après celui-ci.",
    goOn: "Continuer",
    leaveRest: "Laisser le reste",
    close: "Fermer",
    stayed: (count, shown) =>
      count === 1 ? "1 est resté comme avant." : `${shown} sont restés comme avant.`,
    halfway: (count, shown) =>
      count === 1 ? "1 s'est arrêté à mi-chemin." : `${shown} se sont arrêtés à mi-chemin.`,
    added: (count, shown) =>
      count === 1
        ? "1 nouveau est arrivé entre-temps et reste comme il est."
        : `${shown} nouveaux sont arrivés entre-temps et restent comme ils sont.`,
    undo: "Annuler",
    because: (message) => ` : ${message}`,
    unknown: "Un élément qui n'existe plus",
    untitled: ofLists.fr.untitled,

    pressTitle: (label, count) => `« ${label} » pour ${count} ?`,
    pressWhy: "Cela arrive à chacun. Si c'est impossible pour l'un d'eux, vous saurez pourquoi.",
    change: "Modifier…",
    changeTitle: (count) => `En modifier ${count}`,
    changeWhy: "Tous reçoivent la même valeur ici. Le reste de chacun ne change pas.",
    whichField: "Que voulez-vous modifier ?",
    empty: (field) => `Vider ${field}`,
    emptyHint: "Il n'y aura plus rien à cet endroit.",
    emptyTitle: (field, count) => `Vider ${field} pour ${count} ?`,
    emptyWhy: "Ce qui s'y trouve disparaît, et personne ne peut le récupérer.",
    emptyConfirm: (count) => `Vider pour ${count}`,
    changeConfirm: (count) => `En modifier ${count}`,
    changing: (field) => `Modifier ${field}`,
    delete: "Supprimer",
    deleteTitle: (count) => `En supprimer ${count} ?`,
    deleteRecords:
      "Vous pouvez les récupérer pendant 30 jours. Supprimer ne rembourse rien. Ce qui est utilisé reste.",
    deleteEntries: "Les visiteurs ne les voient plus. Vous pouvez les récupérer pendant 30 jours.",
    deleteConfirm: (count) => `En supprimer ${count}`,
    bringBack: "Récupérer",
    erase: "Supprimer pour de bon",
    eraseTitle: (count) => `En supprimer ${count} pour de bon ?`,
    eraseWhy:
      "Leurs informations et leurs fichiers disparaissent maintenant, et personne ne peut les récupérer. Les paiements restent dans vos comptes.",
    approve: "Approuver",
    approveTitle: (count) => `En approuver ${count} ?`,
    approveWhy: "Tout le monde peut les lire sur votre site, comme ils sont maintenant.",
    approveConfirm: (count) => `En approuver ${count}`,
    sendBack: "Renvoyer…",
    sendingBack: "Renvoyer",
    sendBackTitle: (count) => `En renvoyer ${count} ?`,
    sendBackWhy: "Tous reçoivent le même mot. Ce que tout le monde lit ne change pas.",
    publish: "Publier",
    publishTitle: (count) => `En publier ${count}`,
    publishWhy:
      "Les visiteurs les voient aussitôt, avec le brouillon de maintenant. Ce qui n'est pas terminé reste.",
    publishConfirm: (count) => `En publier ${count}`,
    languages: "Dans ces langues",
    leftOut: "Les pages dans d'autres langues peuvent changer aussi",
    leftOutWhy:
      "Une nouvelle section ou un nouvel élément n'est pas sur une page tant que ses textes dans cette langue ne sont pas en ligne, et le filtre « Manque en… » trouve ces contenus. Ce que quelqu'un a retiré disparaît des pages dans toutes les langues.",
    linkTitle: (label, count) => `${label} : ${count}`,
    linkHow: "Que voulez-vous faire ?",
    linkIn: "Les y mettre",
    linkOut: "Les en retirer",
    linkWhy:
      "Les visiteurs le voient tout de suite, si vous pouvez publier. Ce qui a d'autres modifications le garde dans son brouillon.",
    linkConfirm: (count) => `Modifier ${count}`,
    takeOffline: "Mettre hors ligne",
    offlineTitle: (count) => `En mettre ${count} hors ligne ?`,
    offlineWhy:
      "Les visiteurs ne les voient plus, dans aucune langue. Les textes restent ici en brouillon.",
    offlineConfirm: (count) => `En mettre ${count} hors ligne`,
  },
});
