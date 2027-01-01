import { inLanguages } from "../../words";

export const words = inLanguages({
  en: {
    title: "What broke",
    why: "In the last seven days, the newest first. A new one is here after about a minute.",
    none: "No errors in the log of the last seven days",
    noneWhy: "Errors of the site's code and of Pakshi come here about a minute after they happen.",
    noRelease: "No release yet",
    noReleaseWhy: "Once visitors get the site, errors of its code and of Pakshi come here.",
    times: (count: number) => (count === 1 ? "Once" : `${count} times`),
    last: (when: string) => `last ${when}`,
    bySite: "The site's own code",
    byPakshi: "Pakshi",
    at: (place: string) => `at ${place}`,
    more: (total: number) => `${total} things broke in all, and these are the newest.`,
    show: "Show all of it",
    request: (id: string) => `Everything about ${id}`,
    noLines: "The log has nothing about it any more.",
    copy: "Copy for your agent",
    stopped: "Pakshi has stopped trying",
    stoppedWhy:
      "Each of these failed for some hours. The first page of Studio says why, and lets staff try them again once the cause is gone.",
    stoppedUnknown: "Pakshi couldn't check for stopped jobs",
    stoppedUnknownWhy:
      "The site didn't answer, so there may be some. This page tries again every 30 seconds. The first page of Studio lists them too.",
  },
  fr: {
    title: "Ce qui a échoué",
    why: "Pendant les sept derniers jours, le plus récent d'abord. Un nouveau est ici après une minute environ.",
    none: "Aucune erreur dans le journal des sept derniers jours",
    noneWhy:
      "Les erreurs du code du site et de Pakshi arrivent ici une minute environ après qu'elles se produisent.",
    noRelease: "Aucune version pour l'instant",
    noReleaseWhy:
      "Quand les visiteurs reçoivent le site, les erreurs de son code et de Pakshi arrivent ici.",
    times: (count) => (count === 1 ? "Une fois" : `${count} fois`),
    last: (when) => `la dernière ${when}`,
    bySite: "Le code du site",
    byPakshi: "Pakshi",
    at: (place) => `à ${place}`,
    more: (total) => `${total} choses ont échoué en tout, et voici les plus récentes.`,
    show: "Tout afficher",
    request: (id) => `Tout sur ${id}`,
    noLines: "Le journal n'a plus rien à ce sujet.",
    copy: "Copier pour votre agent",
    stopped: "Pakshi n'essaie plus",
    stoppedWhy:
      "Chacun a échoué pendant quelques heures. La première page de Studio dit pourquoi, et permet de réessayer quand la cause a disparu.",
    stoppedUnknown: "Pakshi n'a pas pu vérifier les tâches arrêtées",
    stoppedUnknownWhy:
      "Le site n'a pas répondu, il peut donc y en avoir. Cette page réessaie toutes les 30 secondes. La première page de Studio les montre aussi.",
  },
});
