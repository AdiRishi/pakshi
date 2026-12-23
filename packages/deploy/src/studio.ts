import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

interface Target {
  staff: string;
  authorization: string;
  email: string;
  directory: string;
}

function request(target: Target, path: string, activationToken?: string) {
  const headers = new Headers({
    authorization: target.authorization,
    "Content-Type": "application/json",
  });
  if (activationToken) headers.set("X-Pakshi-Activation", activationToken);
  return new Request(new URL(path, target.staff), {
    method: "POST",
    redirect: "error",
    headers,
    body: JSON.stringify({ email: target.email }),
  });
}

async function saveLink(response: Response, target: Target, kind: "invite" | "reset") {
  const token =
    kind === "invite"
      ? Schema.String.check(Schema.isUUID(4))
      : Schema.NonEmptyString.check(Schema.isMaxLength(128));
  const decode = Schema.decodeUnknownOption(Schema.Struct({ token }));
  const link = decode(await response.json().catch(() => null));
  if (Option.isNone(link)) throw new Error("Studio returned an invalid link.");
  const file = kind === "invite" ? "owner-invite" : "password-reset";
  const path = join(target.directory, file + "-" + crypto.randomUUID() + ".txt");
  // A distinct document URL lets the browser warn about unsaved edits before Studio changes.
  const studio = new URL("studio/?access", target.staff).href;
  await writeFile(path, studio + "#" + kind + "=" + encodeURIComponent(link.value.token) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  return path;
}

export async function inviteOwner(target: Target) {
  const studio = new URL("studio/", target.staff).href;
  const response = await fetch(request(target, "bootstrap"));
  if (response.status === 409) return { studio, inviteFile: undefined };
  if (!response.ok)
    throw new Error(
      `Studio owner setup failed (HTTP ${response.status}). Check the email and staff credentials.`,
    );
  return { studio, inviteFile: await saveLink(response, target, "invite") };
}

export async function issuePasswordReset(
  target: Target & { activationToken?: string },
  send = fetch,
) {
  const response = await send(request(target, "password-resets", target.activationToken));
  if (response.status === 404)
    throw new Error(
      "Check that this host supports password recovery and the email belongs to a current Studio member.",
    );
  if (!response.ok)
    throw new Error(
      `Studio password recovery failed (HTTP ${response.status}). Check the email and host credentials.`,
    );
  return { resetFile: await saveLink(response, target, "reset") };
}
