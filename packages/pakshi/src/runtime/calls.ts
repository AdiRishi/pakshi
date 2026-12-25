import type { CallAnswer, CallMessage, Json, WireRefusal } from "@repo/definition";

import { decode } from "../data/decode.ts";
import { RefusalError, type RefusalCode } from "../refusal.ts";
import { currentContext, type Context } from "./context.ts";
import { signInRedirect } from "./redirect.ts";

/** Asks the Runtime for something, by the names in CALLS.md. */
export type Ask = <Output>(call: string, input: Json, files?: readonly File[]) => Promise<Output>;

/** `extension` is the one that asks, by its ID, or `null` for the site itself. */
export function callerOf(extension: string | null, signInPath: string): Ask {
  return async <Output>(call: string, input: Json, files: readonly File[] = []) => {
    const context = currentContext();
    const answer = await send(
      context,
      { call, input, visitor: context.visitor, extension, run: context.run },
      files,
    );
    if ("refused" in answer) {
      if (answer.refused.code === "signed_out") throw signInRedirect(context, signInPath);
      throw refusalOf(answer.refused);
    }
    if ("failed" in answer) throw new Error(answer.failed);
    // SAFETY: Pakshi's own Runtime answers, in the form that CALLS.md gives for this call.
    return decode(answer.ok) as Output;
  };
}

async function send(context: Context, message: CallMessage, files: readonly File[]) {
  const request = new Request("https://runtime/call", {
    method: "POST",
    ...bodyOf(message, files),
  });
  const response = await context.askRuntime(request);
  if (!response.ok)
    throw new Error(
      `Pakshi's Runtime answered ${message.call} with the status ${response.status}.`,
    );
  if (response.headers.get("Pakshi-Remember-Guest") === "1") context.guestIsUsed = true;
  // SAFETY: The Runtime answers every call that it accepts in this form.
  return (await response.json()) as CallAnswer;
}

function bodyOf(message: CallMessage, files: readonly File[]) {
  const call = JSON.stringify(message);
  if (!files.length) return { body: call, headers: { "Content-Type": "application/json" } };
  const body = new FormData();
  body.set("call", call);
  for (const [place, file] of files.entries()) body.set(String(place), file);
  return { body };
}

function refusalOf(refused: WireRefusal) {
  const { code, fields = [], problems = [], message, fix, collection, rule } = refused;
  // SAFETY: The Runtime has these codes. One from a newer version is still text that code can compare.
  const known = code as RefusalCode;
  const reasons = Object.fromEntries([
    ...fields.map((name) => [name, message]),
    ...[...Map.groupBy(problems, ({ field }) => field)].map(([name, all]) => [
      name,
      all
        .map(({ path, label, message: what }) => (path === name ? what : `${label}: ${what}`))
        .join(" "),
    ]),
  ]);
  return new RefusalError({
    code: known,
    message,
    cause: refused,
    fields: reasons,
    ...(fix !== undefined && { fix }),
    ...(collection !== undefined && { collection }),
    ...(rule !== undefined && { rule }),
  });
}
