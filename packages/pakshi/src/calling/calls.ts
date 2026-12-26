import type { access } from "@repo/access/contract";
import type { accounts, limits } from "@repo/accounts/contract";
import type { Change, data, events, forms, menus } from "@repo/data/contract";
import { type CallAnswer, type CallMessage, rememberGuestHeader } from "@repo/definition/wire";
import type { email } from "@repo/email/contract";
import type { workflows } from "@repo/kernel/contract";
import type { CallsOf, Input, Output, SiteOperationsOf, Tag } from "@repo/module/contract";
import type { payments } from "@repo/payments/contract";
import type { search } from "@repo/search/contract";
import type { ShopCalls } from "@repo/shop/contract";

import { decode, type Decoded } from "../data/decode.ts";
import { RefusalError } from "../refusal.ts";
import { ownName } from "../scope.ts";
import { currentContext, type Context, isInQuery } from "./context.ts";
import { closedRedirect, previewRedirect, signInRedirect } from "./redirect.ts";

type SiteCall =
  | SiteOperationsOf<typeof access>
  | SiteOperationsOf<typeof accounts>
  | SiteOperationsOf<typeof data>
  | SiteOperationsOf<typeof menus>
  | SiteOperationsOf<typeof events>
  | SiteOperationsOf<typeof forms>
  | SiteOperationsOf<typeof email>
  | SiteOperationsOf<typeof limits>
  | SiteOperationsOf<typeof payments>
  | SiteOperationsOf<typeof search>
  | CallsOf<typeof ShopCalls>
  | SiteOperationsOf<typeof workflows>;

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
  const response = await context.askRuntime(request);
  if (!response.ok)
    throw new Error(
      `Pakshi's Runtime answered ${message.call} with the status ${response.status}.`,
    );
  if (response.headers.get(rememberGuestHeader) === "1") context.guestIsUsed = true;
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
