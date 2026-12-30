import {
  type Actor,
  NoProject,
  NotNow,
  Refused,
  type OrganizationRole,
} from "@repo/cloud-contract";
import type { BatchOf } from "pakshi";

import { failWith, ignore } from "../data/refusals";
import { type Asked, saveForCaller } from "../people/people";
import { site } from "../site";
import type { DeedKind, deedStates } from "./kinds";

interface Deed {
  readonly what: DeedKind;
  readonly project?: {
    readonly id: string;
    readonly name: string;
    readonly organizationId: string;
  };
  /** The organization that somebody came into or left, or whose own name this is about. */
  readonly organization?: { readonly id: string; readonly name: string };
  readonly destination?: string;
  readonly role?: OrganizationRole;
  /** See `kinds.ts`. Never the value of a secret. */
  readonly about?: string;
  /** `began` for what goes on afterwards. `endDeed` then says how it ended. */
  readonly state?: "began";
  readonly id?: string;
}

/** Writes down who did something, in one step with what they did. The list of sites shows the last line. */
export function noteIn(
  data: BatchOf<typeof site.system>,
  { accountId, email, deployKey }: Actor,
  { what, project, organization, destination, role, about, state, id = crypto.randomUUID() }: Deed,
) {
  const line = {
    what,
    person: accountId,
    by: email,
    deployKey,
    project: project?.id ?? null,
    projectName: project?.name ?? null,
    organization: project?.organizationId ?? organization?.id ?? null,
    organizationName: organization?.name ?? null,
    destination: destination ?? null,
    role: role ?? null,
    about: about ?? null,
    state: state ?? "done",
  } as const;
  data.deeds.create(line, { id });
  if (project) data.projects.update(project.id, { changedAt: site.now(), lastDeedId: id });
  return id;
}

/** Says how something ended that began. */
export async function endDeed(
  id: string | null,
  state: Exclude<(typeof deedStates)[number], "began">,
) {
  if (id === null) return;
  await site.system.data.deeds.update(id, { state }).catch(ignore("not_found"));
}

/** Lets nobody change something whose permission has just ended. */
export async function asLongAsAllowed<Saved>(
  { name }: Pick<Asked, "name">,
  work: () => Promise<Saved>,
) {
  return await work().catch(
    failWith(() => new NoProject({ project: name }), "condition", "not_found"),
  );
}

/**
 * For what somebody does with a project outside of our records. The line is there first, so that nothing
 * happens without one, and only while they still have permission. It goes if nothing happened, and it
 * keeps saying that this began if nobody can know.
 */
export async function noted<Done>(
  project: Asked,
  { what, about }: Pick<Deed, "what" | "about">,
  work: () => Promise<Done>,
) {
  const id = crypto.randomUUID();
  await asLongAsAllowed(project, () =>
    saveForCaller(project, (data) => {
      const line = { what, project, state: "began", id } as const;
      noteIn(data, project.actor, about === undefined ? line : { ...line, about });
    }),
  );
  let done: Done;
  try {
    done = await work();
  } catch (error) {
    if (error instanceof Refused || error instanceof NotNow)
      await site.system.data.deeds.delete(id, { forever: true });
    // It was made, and `handOut` didn't give it to them.
    if (error instanceof NoProject) await endDeed(id, "failed");
    throw error;
  }
  await endDeed(id, "done");
  return done;
}
