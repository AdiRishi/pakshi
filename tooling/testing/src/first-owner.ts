import { FirstOwnerResult } from "@repo/definition/deployment-api";
import type { Json } from "@repo/definition/wire";
import { hash } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export async function firstOwnerInvitation(
  studioAddress: string,
  answer: Json,
  execute: (statement: string, ...params: string[]) => Promise<Json>,
) {
  const result = Schema.decodeUnknownSync(FirstOwnerResult)(answer);
  if (result.status === "handoff") return result.url;
  if (result.status !== "queued") throw new Error("Studio already has an owner or invitation.");
  // The deployed Worker fixtures have no mailbox. Substitute a known token for the mailed one.
  const token = crypto.randomUUID();
  await execute(
    "UPDATE staff_invitations SET token_hash = ? WHERE id = ?",
    Effect.runSync(hash(token)),
    result.id,
  );
  return new URL("/studio/invitation#" + token, studioAddress).href;
}
