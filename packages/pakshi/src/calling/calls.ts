import type { Change } from "@repo/data/contract";
import { type CallAnswer, type CallMessage, rememberGuestHeader } from "@repo/definition/wire";
import type { webhooks, workflows } from "@repo/kernel/contract";
import type { Input, Output, SiteOperationsOf, Tag } from "@repo/module/contract";
import type { SiteCall as ModulesCall } from "@repo/modules/contracts";

import { decode, type Decoded } from "../data/decode.ts";
import { RefusalError } from "../refusal.ts";
import { ownName } from "../scope.ts";
import { publicRead } from "../worker/public-reads.ts";
import { currentContext, type Context, isInCheck, isInQuery } from "./context.ts";
import { closedRedirect, previewRedirect, signInRedirect } from "./redirect.ts";

/** The kernel is no module, so it stands beside them. */
type SiteCall = ModulesCall | SiteOperationsOf<typeof workflows | typeof webhooks>;

export type Answer<Name extends Tag<SiteCall>> = Decoded<Output<SiteCall, Name>>;

/** Asks the Runtime for something that a module's contract describes. */
export type Ask = <const Name extends Tag<SiteCall>>(
  call: Name,
  input: Input<SiteCall, Name>,
  files?: readonly File[],
) => Promise<Answer<Name>>;

interface Caller {
  /** The one that asks, by its ID, or `null` for the site itself. */
  readonly extension: string | null;
  readonly actor: CallMessage["actor"];
  readonly signInPath: string;
}

/** Pakshi could not do it. The Runtime's log has the reason, under the same ID. */
class RuntimeFailed extends Error {
  override readonly name = "RuntimeFailed";
}
/** Nobody knows whether Pakshi did it. */
class RuntimeUnreachable extends Error {
  override readonly name = "RuntimeUnreachable";
}

export function callerOf({ extension, actor, signInPath }: Caller): Ask {
  return async (call, input, files = []) => {
    const context = currentContext();
    if (actor === "visitor" && !context.visitor)
      throw new Error(
        `This runs without a visitor, so site has nobody to act for. Use ${onSystem(call, input, extension)}.`,
      );
    const answer = await send(
      context,
      {
        call,
        input,
        visitor: context.visitor,
        extension,
        actor,
        run: context.run,
        pressedBy: context.pressedBy,
        ...(isInQuery() && { inQuery: true }),
        ...(isInCheck() && { inCheck: true }),
      },
      files,
    );
    if ("refused" in answer) {
      if (answer.refused.code === "signed_out") throw signInRedirect(context, signInPath);
      if (answer.refused.code === "preview") throw previewRedirect(context);
      if (answer.refused.code === "closed") throw closedRedirect(context);
      throw new RefusalError(answer.refused);
    }
    if ("failed" in answer) throw new RuntimeFailed(answer.failed);
    // SAFETY: Pakshi's own Runtime answers, in the form that the contract gives for this call.
    return decode(answer.ok) as Answer<typeof call>;
  };
}

/** Such as `site.system.data.bookings`, for whoever reaches a call from a handler. */
function onSystem(call: string, input: Parameters<Ask>[1], extension: string | null) {
  const system = extension === null ? "site.system" : "own.system";
  const [module = ""] = call.split(".");
  // Only `data.write` has a list of them.
  const changes = "changes" in input && Array.isArray(input.changes) ? input.changes : [];
  if (changes.length > 1) return `${system}.batch`;
  const [change]: readonly Change[] = changes;
  const collection = "collection" in input ? input.collection : change?.collection;
  return module === "data" && collection !== undefined
    ? `${system}.data.${ownName({ extension }, collection)}`
    : `${system}, as in ${system}.${module}`;
}

async function send(context: Context, message: CallMessage, files: readonly File[]) {
  const request = new Request("https://runtime/call", {
    method: "POST",
    ...bodyOf(message, files),
  });
  const read = await publicRead(context, message, request).catch(() => undefined);
  if (read?.answer) return read.answer;
  const response = await context.askRuntime(request).catch((cause: unknown) => {
    const why = cause instanceof Error ? cause.message : String(cause);
    throw new RuntimeUnreachable(`Pakshi gave no answer to ${message.call}. ${why}`, { cause });
  });
  if (!response.ok)
    throw new RuntimeUnreachable(
      `Pakshi's Runtime answered ${message.call} with the status ${response.status}.`,
    );
  if (response.headers.get(rememberGuestHeader) === "1") context.guestIsUsed = true;
  // SAFETY: The Runtime answers every call that it accepts in this form.
  const answer = (await response.json()) as CallAnswer;
  if (read) await read.keep(response.headers, answer).catch(() => undefined);
  return answer;
}

function bodyOf(message: CallMessage, files: readonly File[]) {
  const call = JSON.stringify(message);
  if (!files.length) return { body: call, headers: { "Content-Type": "application/json" } };
  const body = new FormData();
  body.set("call", call);
  for (const [place, file] of files.entries()) body.set(String(place), file);
  return { body };
}
