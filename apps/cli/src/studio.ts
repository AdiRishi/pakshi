import { readFile } from "node:fs/promises";
import { dirname } from "node:path";

import { inviteOwner } from "@repo/deploy";
import { Flag } from "effect/cli";
import * as Option from "effect/Option";

export const owner = Flag.String("owner").pipe(
  Flag.optional,
  Flag.withDescription(
    "Create a private invitation to set up the first Studio account at this email address",
  ),
);

export async function studioAccess(
  staff: string,
  headerFile: string,
  email: Option.Option<string>,
) {
  if (Option.isNone(email))
    return { studio: new URL("studio/", staff).href, inviteFile: undefined };
  const authorization = (await readFile(headerFile, "utf8"))
    .replace(/^Authorization:\s*/iu, "")
    .trim();
  return inviteOwner({ staff, authorization, email: email.value, directory: dirname(headerFile) });
}
