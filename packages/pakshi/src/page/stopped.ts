import { chooseLanguage, offline, pickLanguage } from "@repo/definition/texts";

import type { Context } from "../calling/context.ts";
import type { RefusalError } from "../refusal.ts";
import type { Answer, WrittenRefusals } from "./types.ts";

export type NotDone = Extract<Answer<never, string>, { ok: false }>;

/** What `refuse` throws. */
export class Stopped extends Error {
  override readonly name = "Stopped";
  readonly code: string;
  /** A sentence of its own, or what is wrong with each input. */
  readonly why: string | { readonly [name: string]: string };

  constructor(code: string, why: string | { readonly [name: string]: string } = {}) {
    super(`An action stopped with "${code}".`);
    this.code = code;
    this.why = why;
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

/** The site's own sentence for a code, if it has one. */
export function wordsFor({ site, reads }: Context, code: string, refusals: WrittenRefusals) {
  const words = Object.hasOwn(refusals, code) ? refusals[code] : undefined;
  if (words === undefined || typeof words === "string") return words;
  return words[pickLanguage(reads, site.definition.languages)];
}

/** A refusal of Pakshi, as the visitor reads it. */
export async function refusedByPakshi(
  context: Context,
  { code, cause }: RefusalError,
  refusals: WrittenRefusals,
  inputs: readonly string[],
): Promise<NotDone> {
  const message = wordsFor(context, code, refusals);
  // What is wrong with one input is said better by its field.
  if (message !== undefined && !cause.problems?.length)
    return { ok: false, code, message, fields: {} };
  return sayWhy(context, code, inputs, cause);
}

/** What `refuse` was called with. */
export async function refusedBySite(
  context: Context,
  { code, why }: Stopped,
  refusals: WrittenRefusals,
): Promise<NotDone> {
  if (typeof why === "string") return { ok: false, code, message: why, fields: {} };
  const message = wordsFor(context, code, refusals);
  if (message !== undefined) return { ok: false, code, message, fields: why };
  return { ...(await sayWhy(context, code)), fields: why };
}

export const pageFailure = ({ site, reads, work }: Context) =>
  offline.in(chooseLanguage(reads, site.definition))("pageFailed", { id: work.request });

/** For a fault. The visitor gets the ID of its line in the log. */
export const failed = (context: Context): Promise<NotDone> =>
  sayWhy(context, "failed").catch(() => ({
    ok: false,
    code: "failed",
    message: pageFailure(context),
    fields: {},
  }));
