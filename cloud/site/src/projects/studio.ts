import { Refused } from "@repo/cloud-contract";

import { endDeed, noteIn } from "../deeds/note";
import { handOut, openProjectFor } from "../people/people";
import { authorize, hasChanged, save } from "../people/save";
import { foundIn, limitTo, openPlatform } from "../platform";
import { site } from "../site";
import { openToChange } from "./projects";
import { atRest } from "./record";

interface Nomination {
  readonly name: string;
  readonly projectId: string;
  readonly ownership: number;
  readonly email: string;
  readonly replace: string | null;
}

export async function nominate(account: { readonly id: string }, input: Nomination) {
  const project = await openProjectFor(account, input.name, "studio.setup");
  const { id, name, ownership, actor, right, version, nextOwnership } = project;
  if (id !== input.projectId || ownership !== input.ownership) throw hasChanged();
  await openToChange(project);
  if (!project.liveBuildId || project.run || project.rewindId || project.restoring)
    throw new Refused({
      reason: "Wait for a live deployment before inviting the first Studio owner.",
    });
  await limitTo(10, "studio-nomination", id);
  const email = input.email.toLowerCase();
  const deed = crypto.randomUUID();
  const studioOwnership = nextOwnership ?? project.studioOwnership;

  const record = authorize(() =>
    save({ actor, right }, (data) => {
      data.projects.update(
        id,
        { studioOwnership, nextOwnership: null },
        {
          if: { ...atRest, rewindId: null, version, ownership },
        },
      );
      noteIn(data, actor, {
        id: deed,
        what: "studio.nominated",
        project,
        about: email,
        state: "began",
      });
    }),
  );
  return handOut(project, async () => {
    const result = await openPlatform().inviteFirstOwner(
      { id, name },
      { ownership: studioOwnership ?? ownership, email, replace: input.replace },
      record,
    );
    if (result.status === "refused") await endDeed(deed, "failed");
    const { invitation } = foundIn(result);
    if (invitation.status === "queued") await endDeed(deed, "done");
    else
      await site.system.data.deeds.update(deed, {
        what: invitation.status === "initialized" ? "studio.initialized" : "studio.pending",
        about: null,
        state: "done",
      });
    return invitation;
  });
}
