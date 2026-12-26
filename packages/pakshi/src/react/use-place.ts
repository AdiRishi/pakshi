import { useRouterState } from "@tanstack/react-router";

import { placeOfPage } from "#form-page";

/**
 * The address of the page that is there. While somebody goes to another one, that is still this one,
 * and `location` names the next.
 */
const useShownPage = () =>
  useRouterState({
    select({ matches }) {
      const { pathname = "/", search } = matches.at(-1) ?? {};
      const words = Object.entries({ ...search }).flatMap(([name, word]) =>
        typeof word === "string" ? [[name, word]] : [],
      );
      return `${pathname}?${new URLSearchParams(words).toString()}`;
    },
  });

export const usePlace = () => placeOfPage(useShownPage());
