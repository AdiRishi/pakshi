import { type Actor, NotNow, Refused } from "@repo/cloud-contract";
import type { BatchOf } from "pakshi";

import { site } from "../site";
import type { DeedKind } from "./kinds";

interface Deed {
  readonly what: DeedKind;
  readonly project?: { readonly id: string; readonly name: string; readonly teamId: string };
  /** See `kinds.ts`. Never the value of a secret. */
  readonly about?: string;
}

const lineOf = ({ accountId, email, deployKey }: Actor, { what, project, about }: Deed) => ({
  what,
  person: accountId,
  by: email,
  deployKey,
  project: project?.id ?? null,
  projectName: project?.name ?? null,
  team: project?.teamId ?? null,
  about: about ?? null,
});

/** Writes down who did something, in one step with what they did. */
export const noteIn = (data: BatchOf<typeof site.system>, actor: Actor, deed: Deed) =>
  void data.deeds.create(lineOf(actor, deed));

/**
 * The same for what happens outside of our records. The line is there first, so that nothing happens
 * without one, and it goes if nothing happened.
 */
export async function noted<Done>(actor: Actor, deed: Deed, work: () => Promise<Done>) {
  const { id } = await site.system.data.deeds.create(lineOf(actor, deed));
  try {
    return await work();
  } catch (error) {
    if (error instanceof Refused || error instanceof NotNow)
      await site.system.data.deeds.delete(id, { forever: true });
    throw error;
  }
}
