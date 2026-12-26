/*
 * The log has no place for free text. A line has these names and no others, and a text that isn't a
 * plain name of the code is left out. So a value that somebody saved, an address or a key can't get
 * in, also by mistake.
 */

/** What a line says about the work that it belongs to. */
export interface Facts {
  /** Such as "records.change". */
  readonly operation?: string;
  /** The address as the code has it, such as "/pakshi/files/:id", without what stood in the places. */
  readonly route?: string;
  readonly release?: number;
  readonly job?: string;
  readonly attempt?: number;
  readonly schedule?: string;
  /** The site's own code, such as "action:bookings.confirm". */
  readonly handler?: string;
  readonly step?: string;
  /** Which of the ways in: "studio", "site", "preview", "platform". */
  readonly door?: string;
  readonly method?: string;
  readonly status?: number;
  readonly ms?: number;
  /** How a job ended: "done", "again", "refused" or "given_up". */
  readonly outcome?: string;
  /** The module that made a mistake while another one asked it for something. */
  readonly module?: string;
  /** What that was: an operation or a hook, such as "accounts.erased". */
  readonly doing?: string;
  /** Why something was refused, such as "full". */
  readonly code?: string | undefined;
}

/** What went wrong, without its message, because a message can have a value in it. */
export interface Problem {
  /** The kinds of the error and of what caused it, such as "SqlError < ConstraintError". */
  readonly error: string;
  /** Where in the code. */
  readonly at: readonly string[];
}

export interface Line extends Facts, Partial<Problem> {
  /** A sentence of the code itself, such as "A call failed". */
  readonly what: string;
  /** Finds all lines of one request or one job. */
  readonly request: string | null;
}

/**
 * The site's code gives a step its name, so it may be a sentence. What stands for one person, such as
 * a number or an address, doesn't get in.
 */
const stepName = (name: string) => name.replaceAll(/\S*@\S*|\d+/gu, "#").slice(0, 120);

/** It has no space and no "@", so a name, an address and most sentences don't fit. */
const plain = /^[\w.:/*$-]{1,120}$/u;
export const isPlain = (text: string) => plain.test(text);

const names = [
  "operation",
  "route",
  "release",
  "job",
  "attempt",
  "schedule",
  "handler",
  "step",
  "door",
  "method",
  "status",
  "ms",
  "outcome",
  "module",
  "doing",
  "code",
] as const satisfies readonly (keyof Facts)[];

const factsIn = (facts: Facts) =>
  Object.fromEntries(
    names.flatMap((name) => {
      if (name === "step" && facts.step !== undefined) return [[name, stepName(facts.step)]];
      const value = facts[name];
      return value === undefined || !isPlain(String(value)) ? [] : [[name, value]];
    }),
  );

/** A refused or failed call can still be an HTTP 200. */
export function keepSummary(
  { request, hasFailed }: { readonly request: string; readonly hasFailed: boolean },
  { status, code, outcome }: Facts,
) {
  if (hasFailed || code !== undefined || (status !== undefined && status >= 400)) return true;
  if (outcome !== undefined && outcome !== "done") return true;
  // FNV-1a puts the same request in the sample on both Workers, even for sequential request IDs.
  let hash = 2_166_136_261;
  for (const letter of request) hash = Math.imul(hash ^ letter.charCodeAt(0), 16_777_619);
  return (hash >>> 0) % 10 === 0;
}

type Level = "info" | "warn" | "error";

/**
 * Writes one line. It is an object and no text, so that Cloudflare makes it searchable by each name. Only the site's own Worker
 * gives a `message`, for what the site's own code threw or what is wrong with its definition.
 */
export function writeLine(
  level: Level,
  { what, request, error, at, ...facts }: Line,
  message?: string,
) {
  console[level]({
    level,
    what,
    request: request !== null && isPlain(request) ? request : null,
    ...factsIn(facts),
    ...(error !== undefined && { error, at }),
    ...(message !== undefined && { message }),
  });
}
