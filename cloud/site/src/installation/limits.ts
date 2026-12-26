import { NotNow, Refused } from "@repo/cloud-contract";
import { type Limits, usualEmailsADay } from "@repo/cloud-contract/limits";

import { noteIn } from "../deeds/note";
import type { OpenedProject } from "../people/people";
import { type By, save } from "../people/save";
import { foundIn, openPlatform } from "../platform";
import { site } from "../site";

const only = "only";

/** What an administrator has said. Whoever has no number of their own has the one for all. */
export async function readLimits(): Promise<Limits> {
  const [all, own] = await Promise.all([
    site.system.data.limits.get({ id: only }),
    site.system.data.projects.all({
      where: { emailsADay: { not: null } },
      orderBy: { name: "asc" },
    }),
  ]);
  return {
    forAll: all?.emailsADay ?? usualEmailsADay,
    sites: own.flatMap(({ name, emailsADay }) =>
      emailsADay === null ? [] : [{ name, emailsADay }],
    ),
  };
}

/** The edge counts the emails, and has no way to these records. It is safe to repeat. */
export async function tellLimits() {
  foundIn(await openPlatform().setLimits(await readLimits()));
}

async function tellNow() {
  try {
    await tellLimits();
  } catch (error) {
    if (!(error instanceof Refused || error instanceof NotNow)) throw error;
    throw new Refused({
      reason: `The number is saved, but it doesn't count yet. ${error.reason}`,
    });
  }
}

export async function limitAll(by: By, emailsADay: number) {
  const known = await site.system.data.limits.get({ id: only });
  await save(by, (data) => {
    if (known) data.limits.update(only, { emailsADay });
    else data.limits.create({ emailsADay }, { id: only });
    noteIn(data, by.actor, { what: "limits.emails", about: String(emailsADay) });
  });
  await tellNow();
}

/** With `null`, the project has the number for all again. */
export async function limitOne(project: OpenedProject, emailsADay: number | null) {
  await save(project, (data) => {
    data.projects.update(project.id, { emailsADay });
    noteIn(data, project.actor, {
      what: "limits.emails",
      project,
      about: emailsADay === null ? "" : String(emailsADay),
    });
  });
  await tellNow();
}
