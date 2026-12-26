import { isNotFound, isRedirect } from "@tanstack/react-router";

/** What leads to another page, or says that there is none, is an answer and no failure. */
export const leadsOn = <Thrown>(thrown: Thrown) =>
  thrown instanceof Response || isRedirect(thrown) || isNotFound(thrown);
