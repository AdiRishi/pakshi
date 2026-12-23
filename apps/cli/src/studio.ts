import { readFile } from "node:fs/promises";
import { dirname } from "node:path";

import { inviteOwner, issuePasswordReset } from "@repo/deploy";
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
  invite: Option.Option<string>,
  reset: Option.Option<string> = Option.none(),
) {
  const access = {
    studio: new URL("studio/", staff).href,
    inviteFile: undefined,
    resetFile: undefined,
  };
  if (Option.isSome(invite) && Option.isSome(reset))
    throw new Error("Choose either --owner or --reset-password.");
  const email = Option.isSome(reset) ? reset : invite;
  if (Option.isNone(email)) return access;
  const authorization = (await readFile(headerFile, "utf8"))
    .replace(/^Authorization:\s*/iu, "")
    .trim();
  const target = { staff, authorization, directory: dirname(headerFile), email: email.value };
  const link = Option.isSome(reset) ? await issuePasswordReset(target) : await inviteOwner(target);
  return { ...access, ...link };
}
