import type { SecretReader } from "@repo/cloud-projects";

import { noted } from "../deeds/note";
import type { Asked } from "../people/people";
import { foundIn, limitTo, openPlatform } from "../platform";
import type { Project } from "./projects";

export interface GivenSecret {
  readonly name: string;
  readonly value: string;
  readonly reader: SecretReader;
}

export async function limitSecrets({ id }: Pick<Project, "id">) {
  await limitTo(10, "secret", id, "minute");
  await limitTo(60, "secret", id);
}

/** Saves what a build still needs, or nothing if any of it is there by now. */
export async function completeSecrets(
  project: Asked,
  build: string,
  secrets: readonly GivenSecret[],
) {
  const save = secrets.reduce(
    (work, { name }) =>
      () =>
        noted(project, { what: "secret.set", about: name }, work),
    async () => {
      foundIn(await openPlatform().completeSecrets(project, build, secrets));
    },
  );
  await save();
}
