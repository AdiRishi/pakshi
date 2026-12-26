import { StaffCallFailed, StaffRefusal } from "@repo/staff-client";

import { inLanguages, useWords } from "./i18n/words.ts";

const words = inLanguages({
  en: {
    connection: "Studio can't reach your site. Check your connection and try again.",
    server: "Something went wrong. Try again in a moment.",
    serverWithId: (id: string) =>
      `Something went wrong. Try again in a moment. If it happens again, give this number to whoever looks after your site: ${id}`,
  },
  fr: {
    connection: "Studio n'arrive pas à joindre votre site. Vérifiez votre connexion et réessayez.",
    server: "Quelque chose n'a pas fonctionné. Réessayez dans un instant.",
    serverWithId: (id) =>
      `Quelque chose n'a pas fonctionné. Réessayez dans un instant. Si cela se reproduit, donnez ce numéro à la personne qui s'occupe de votre site : ${id}`,
  },
});

/** Gives a function that says in the reader's language what went wrong. */
export function useExplain() {
  const text = useWords(words);
  return (error: Error) => {
    // The Runtime says why it refused something.
    if (error instanceof StaffRefusal) return error.message;
    // It answered, so the connection is fine.
    if (error instanceof StaffCallFailed && error.cause === undefined)
      return error.request === null ? text.server : text.serverWithId(error.request);
    return text.connection;
  };
}
