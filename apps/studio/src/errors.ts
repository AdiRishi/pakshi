import { useTranslation } from "react-i18next";

import { describeError } from "./api.ts";

/** Gives a function that says in the reader's language what went wrong. */
export function useExplain() {
  const { t, i18n } = useTranslation();
  return (error: Error) => describeError(t, i18n.language, error);
}
