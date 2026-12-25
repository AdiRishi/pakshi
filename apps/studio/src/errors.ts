import { useTranslation } from "react-i18next";

import { describeError } from "./api.ts";

/** Gives a function that says in the reader's language what went wrong. */
export function useExplain() {
  const { t } = useTranslation("start");
  return (error: Error) => describeError(t, error);
}
