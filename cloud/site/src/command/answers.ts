import {
  type SitePermission,
  OrganizationOwnerNeeded,
  NoProject,
  NotNow,
  Refused,
} from "@repo/cloud-contract";
import { notFound } from "@tanstack/react-router";

import { AdministratorNeeded, NoOrganization, handOut, openProjectFor } from "../people/people";
import { sentenceOnPage } from "./on-page";

/** Whether it says no to whoever asked. Everything else is our mistake. */
const saysNo = <Thrown>(error: Thrown) =>
  error instanceof Refused ||
  error instanceof NotNow ||
  error instanceof OrganizationOwnerNeeded ||
  error instanceof AdministratorNeeded ||
  error instanceof NoProject ||
  error instanceof NoOrganization;

/** What stops the buttons and forms of this site. Each time there is a better sentence. */
export const refusals = { refused: "This doesn't work now." };
/** Its words for a page. Whoever reads a page may have no terminal. */
function wordsOf(error: Error) {
  if (error instanceof NoProject)
    return "This site isn't here any more, or your permissions have changed.";
  return sentenceOnPage(error) ?? error.message;
}
type Refuse = (code: "refused", sentence: string) => never;

/** Does what a button is for. What says no to it is what the visitor reads. */
export async function orRefuse<Done>(refuse: Refuse, work: () => Promise<Done>) {
  try {
    return await work();
  } catch (error) {
    if (saysNo(error)) return refuse("refused", wordsOf(error));
    throw error;
  }
}

/** Gives an answer, or why there is none, for a part of a page. */
export async function answerOf<Answer extends object>(work: () => Promise<Answer>) {
  try {
    return await work();
  } catch (error) {
    if (saysNo(error)) return { problem: wordsOf(error) };
    throw error;
  }
}

/** For what a page shows. Whoever may not see it finds nothing. */
export async function orNotFound<Shown>(work: Promise<Shown>) {
  try {
    return await work;
  } catch (error) {
    throw error instanceof NoProject ||
      error instanceof NoOrganization ||
      error instanceof AdministratorNeeded
      ? notFound()
      : error;
  }
}

export function readProject<A>(
  account: { readonly id: string },
  name: string,
  permission: SitePermission | "studio.setup",
  read: (project: Awaited<ReturnType<typeof openProjectFor>>) => Promise<A>,
) {
  return orNotFound(
    openProjectFor(account, name, permission).then((project) =>
      handOut(project, () => read(project)),
    ),
  );
}
