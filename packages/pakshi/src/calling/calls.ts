import type { Change } from "@repo/data/contract";
import {
  callBody,
  openAudience,
  type CallAnswer,
  type CallMessage,
  rememberGuestHeader,
} from "@repo/definition/wire";
import type { webhooks, workflows } from "@repo/kernel/contract";
import type { Input, Output, SiteOperationsOf, Tag } from "@repo/module/contract";
import { adviceFor, authorError, type JsonObject, type Value } from "@repo/module/site";
import type { SiteCall as ModulesCall } from "@repo/modules/contracts";

import { decode, type Decoded } from "../data/decode.ts";
import type { AddedModuleParts } from "../definition/added-module.ts";
import { RefusalError } from "../refusal.ts";
import { ownName } from "../scope.ts";
import { publicRead } from "../worker/public-reads.ts";
import { sendAvailability } from "./availability.ts";
import { currentContext, type Context, isInCheck, isInQuery } from "./context.ts";
import { closedRedirect, previewRedirect, signInRedirect } from "./redirect.ts";

/** The kernel is no module, so it stands beside them. */
export type SiteCall = ModulesCall | SiteOperationsOf<typeof workflows | typeof webhooks>;

export type CallResult<Name extends Tag<SiteCall>> = Decoded<Output<SiteCall, Name>>;

export type Ask = ReturnType<typeof callerOf>;

export interface AddedOperation {
  readonly module: AddedModuleParts;
  readonly operation: string;
}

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

const dataReads = new Set<Tag<SiteCall>>([
  "data.get",
  "data.list",
  "data.count",
  "data.tally",
  "data.left_many",
]);

export function callerOf({ extension, actor, signInPath }: Caller) {
  function ask(added: AddedOperation, input: JsonObject): Promise<Value>;
  // SAFETY: The Runtime encodes each built-in reply with that call's success schema.
  // TypeScript cannot check that decode returns the corresponding CallResult<Name>.
  function ask<const Name extends Tag<SiteCall>>(
    call: Name,
    input: Input<SiteCall, Name>,
    files?: readonly File[],
  ): Promise<CallResult<Name>>;
  async function ask(
    name: Tag<SiteCall> | AddedOperation,
    input: JsonObject,
    files: readonly File[] = [],
  ): Promise<Value | void> {
    const context = currentContext();
    if (actor === "visitor" && !context.visitor)
      throw authorError(
        "A handler runs without a visitor. Use site.system or own.system.",
        new Error(
          `This runs without a visitor, so site has nobody to act for. Use ${onSystem(name, input, extension)}.`,
        ),
      );
    // A write must not overtake a pending read or land between places in the same batch.
    if (typeof name !== "string" || !dataReads.has(name)) sendAvailability(context);
    const answer = await send(
      context,
      {
        call: typeof name === "string" ? name : `${name.module.id}.${name.operation}`,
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
    return decode(answer.ok);
  }
  return ask;
}

/** Such as `site.system.data.bookings`, for whoever reaches a call from a handler. */
function onSystem(
  call: Tag<SiteCall> | AddedOperation,
  input: JsonObject,
  extension: string | null,
) {
  const system = extension === null ? "site.system" : "own.system";
  if (typeof call !== "string") return `${system}.modules`;
  const [module = ""] = call.split(".");
  // Only `data.write` has a list of them.
  const changes = call === "data.write" && Array.isArray(input.changes) ? input.changes : [];
  if (changes.length > 1) return `${system}.batch`;
  const [change]: readonly Change[] = changes;
  const collection = "collection" in input ? input.collection : change?.collection;
  if (module === "data" && typeof collection === "string")
    return `${system}.data.${ownName({ extension }, collection)}`;
  // The Runtime keeps the shop's markets in a module of their own.
  return `${system}, as in ${system}.${module === "pricing" ? "shop" : module}`;
}

/** The Runtime checks this Worker's release before any selector or nested handler runs. */
export async function checkSelection(context: Context, handler: string) {
  const answer = await send(
    context,
    {
      call: openAudience,
      input: handler,
      actor: "business",
      visitor: null,
      extension: null,
      run: context.run,
      pressedBy: context.pressedBy,
    },
    [],
  );
  if ("refused" in answer) throw new RefusalError(answer.refused);
  if ("failed" in answer) throw new RuntimeFailed(answer.failed);
  return answer.ok;
}

async function send(context: Context, message: CallMessage, files: readonly File[]) {
  const body = callBody(JSON.stringify(message), files);
  const headers = new Headers();
  if (typeof body === "string") headers.set("Content-Type", "application/json");
  const read = await publicRead(context, message, headers).catch(() => undefined);
  if (read?.answer) return read.answer;
  const request = () => new Request("https://runtime/call", { method: "POST", headers, body });
  const response = await context.askRuntime(request).catch((cause: unknown) => {
    const guidance = adviceFor(cause);
    const error = new RuntimeUnreachable(guidance ?? `Pakshi gave no answer to ${message.call}.`, {
      cause,
    });
    throw guidance ? authorError(guidance, error) : error;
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
