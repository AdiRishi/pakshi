import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as Schema from "effect/Schema";

interface Invitation {
  staff: string;
  authorization: string;
  email: string;
  directory: string;
}

const decodeInvitation = Schema.decodeUnknownSync(
  Schema.Struct({ token: Schema.String.check(Schema.isUUID(4)) }),
);

export async function inviteOwner({ staff, authorization, email, directory }: Invitation) {
  const studio = new URL("studio/", staff).href;
  const response = await fetch(new URL("bootstrap", staff), {
    method: "POST",
    redirect: "error",
    headers: { authorization, "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (response.status === 409) return { studio, inviteFile: undefined };
  if (!response.ok)
    throw new Error(
      `Studio owner setup failed (HTTP ${response.status}). Check the email and staff credentials.`,
    );
  const { token } = decodeInvitation(await response.json());
  const inviteFile = join(directory, "owner-invite-" + crypto.randomUUID() + ".txt");
  await writeFile(inviteFile, studio + "#invite=" + encodeURIComponent(token) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  return { studio, inviteFile };
}
