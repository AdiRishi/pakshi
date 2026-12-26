import { pickLanguage } from "@repo/definition/texts";

import type { Context } from "../calling/context.ts";
import type { RefusalError } from "../refusal.ts";
import type { Answer, WrittenRefusals } from "./types.ts";

export type NotDone = Extract<Answer<never, string>, { ok: false }>;

/** What `refuse` throws. */
export class Stopped extends Error {
  override readonly name = "Stopped";
  readonly code: string;
  readonly fields: { readonly [name: string]: string };

  constructor(code: string, fields: { readonly [name: string]: string } = {}) {
    super(`An action stopped with "${code}".`);
    this.code = code;
    this.fields = fields;
  }
}

/** Asks the Runtime for the words, which has them in the languages of visitors. */
async function sayWhy(
  { site, reads, work }: Context,
  code: string,
  inputs: readonly string[] = [],
  { says, problems = [], fields = [] }: Partial<RefusalError["cause"]> = {},
): Promise<NotDone> {
  const said = await site.ask("data.say_why", {
    code,
    reads,
    id: work.request,
    inputs,
    fields,
    problems: problems.map(({ path, label, message, says: why = message }) => ({
      path,
      label,
      says: why,
    })),
    ...(says !== undefined && { says }),
  });
  return { ok: false, code, ...said };
}

/** A refusal of Pakshi, as the visitor reads it. */
export const refusedByPakshi = (
  context: Context,
  { code, cause }: RefusalError,
  inputs: readonly string[],
) => sayWhy(context, code, inputs, cause);

/** What `refuse` was called with. */
export async function refusedBySite(
  context: Context,
  { code, fields }: Stopped,
  refusals: WrittenRefusals,
): Promise<NotDone> {
  const words = refusals[code];
  if (words === undefined) return { ...(await sayWhy(context, code)), fields };
  const { languages } = context.site.definition;
  const message =
    typeof words === "string" ? words : (words[pickLanguage(context.reads, languages)] ?? code);
  return { ok: false, code, message, fields };
}

/** For a fault. The visitor gets the ID of its line in the log. */
export const failed = (context: Context): Promise<NotDone> =>
  sayWhy(context, "failed").catch(() => ({
    ok: false,
    code: "failed",
    message: `This didn't work. Please try again. If it goes wrong once more, tell us this number: ${context.work.request}.`,
    fields: {},
  }));
