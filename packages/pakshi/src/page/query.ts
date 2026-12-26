import type { ValueObject } from "@repo/module/site";
import { isNotFound, isRedirect, notFound, type NotFoundError } from "@tanstack/react-router";

import { type Context, currentContext, type HeadAt, runAs } from "../calling/context.ts";
import { signInRedirect } from "../calling/redirect.ts";
import { signInPath } from "../features/accounts.ts";
import { isRefusal } from "../refusal.ts";
import { about, fieldsOfInput, type ServedWithFields, type Returned, type Run } from "./call.ts";
import { checkAnswer } from "./check-answer.ts";
import { hideFailure } from "./hide-failure.ts";
import type { FieldsOf, Passed, WrittenInput } from "./input.ts";
import { readInput } from "./read-input.ts";
import { sendFile } from "./send-file.ts";
import type { Answered, Awaitable, Query, QueryOptions } from "./types.ts";
import { whoIsHere } from "./who-is-here.ts";

/** What a browser gets. */
export interface Shown {
  readonly answer: Returned;
  readonly heads: readonly HeadAt[];
}

interface Written {
  readonly input?: WrittenInput;
  readonly signedIn?: boolean;
  readonly run: Run;
}

/**
 * What a page reads. Export it from a file in `src` that has only queries and actions, and call it in
 * a loader. It runs on the server. What it returns goes to the browser, so return what the page shows.
 * Pakshi checks the input before `run`. `return notFound()`, from the router, shows the page for what
 * isn't there. A `File` that it returns is saved by the browser: a CSV, a PDF. Anybody can call it with
 * any input, also without your page, so for `src/handlers` write a plain function.
 *
 * ```ts
 * export const oneClass = query({
 *   input: { slug: field.text() },
 *   run: async ({ input }) => (await site.data.classes.get(input)) ?? notFound(),
 * });
 * ```
 */
export function query<
  const I extends WrittenInput = {},
  R = Returned,
  const G extends boolean = false,
>(
  options: (() => Awaitable<R | NotFoundError>) | QueryOptions<I, R, G>,
): Query<Passed<FieldsOf<I>>, Answered<Awaited<R>>>;
export function query(written: Written | Run) {
  const { input, signedIn = false, run } = written instanceof Function ? { run: written } : written;
  const fields = fieldsOfInput(input);

  async function ask(context: Context, given: ValueObject) {
    const values = await readInput(context, fields, given).catch(<Thrown>(error: Thrown) => {
      if (!isRefusal(error)) throw error;
      // What a page reads by comes out of its address, and there is no page for this one.
      if (!context.work.isOnline)
        console.warn(`${known.name ?? "A query"} got an input that doesn't fit. ${error.message}`);
      throw notFound();
    });
    const account = signedIn ? await runAs("query", () => whoIsHere(context)) : undefined;
    if (account === null) throw signInRedirect(context, signInPath(context.site.definition));
    const heads: HeadAt[] = [];
    // SAFETY: The input was read by the fields that the type of `run` comes from.
    const answer = await runAs("query", () => run({ input: values, account } as never), heads);
    if (isNotFound(answer) || isRedirect(answer)) throw answer;
    checkAnswer(answer);
    // Not before, because a page that isn't there must not have the title of the entry.
    context.heads.push(...heads);
    return answer;
  }
  const read = async (given: ValueObject = {}) => {
    const context = currentContext();
    return ask(context, given).catch(async <Thrown>(error: Thrown) => {
      if (isNotFound(error) || isRedirect(error) || !context.work.isOnline) throw error;
      throw await hideFailure(context, known.name, error);
    });
  };
  const known: ServedWithFields = {
    kind: "query",
    fields,
    // A query has no files, so TanStack Start sends its input as it is.
    async serve(data) {
      const answer = await read(data instanceof FormData ? {} : data);
      if (answer instanceof File) return sendFile(answer);
      return { answer, heads: currentContext().heads } satisfies Shown;
    },
  };
  // SAFETY: The first signature says what a page passes and gets, and the input is checked above.
  return Object.assign(read, { [about]: known }) as never;
}
