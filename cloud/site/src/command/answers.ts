import { AdminNeeded, NoProject, NotNow, Refused, type Role } from "@repo/cloud-contract";
import { notFound } from "@tanstack/react-router";

import { NoOrganization, openProjectFor } from "../people/people";
import { site } from "../site";

/** Gives an answer, or why there is none, for whoever asked. Everything else is our mistake. */
export async function answerOf<Answer extends object>(work: () => Promise<Answer>) {
  try {
    return await work();
  } catch (error) {
    if (
      error instanceof Refused ||
      error instanceof NotNow ||
      error instanceof AdminNeeded ||
      error instanceof NoProject ||
      error instanceof NoOrganization
    )
      return { problem: error.message };
    throw error;
  }
}

/** Does what a button is for. It returns why that didn't work, or nothing. */
export async function problemOf<Done>(work: () => Promise<Done>) {
  const answer = await answerOf(async () => ({ done: await work() }));
  return "problem" in answer ? answer.problem : undefined;
}

/** The project in the address of a page, and who has opened it. */
export async function openForVisitor(name: string, needed: Role = "developer") {
  const account = await site.accounts.require();
  return { account, project: await openProjectFor(account, name, needed) };
}

/** For what a page shows. Whoever may not see it finds nothing. */
export async function orNotFound<Shown>(work: Promise<Shown>) {
  try {
    return await work;
  } catch (error) {
    throw error instanceof NoProject || error instanceof NoOrganization ? notFound() : error;
  }
}
