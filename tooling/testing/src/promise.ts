import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";

import type { Json } from "@repo/definition/wire";
import type { AnyCalls } from "@repo/module/host";
import type * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as Schema from "effect/Schema";

import { type Described, misread, refTo, type Shape } from "./promise/misread.ts";

/** One thing that somebody asks a Runtime for: what they send, and what they get. */
export interface Part {
  readonly input?: Schema.Top;
  readonly output?: Schema.Top;
}
export interface Promised {
  /** Where the contract is written down. */
  readonly file: string;
  /** Write the updated contract instead of reporting a stale file. Defaults to WRITE_PROMISE. */
  readonly write?: boolean;
  /** Who can be older or newer than the one that answers, such as "site". */
  readonly asks: string;
  /** Such as "Runtime". */
  readonly answers: string;
  /** Why each number is another one than that before it. How many there are is the number of now. */
  readonly reasons: readonly string[];
  /** The oldest number with which this version still works. */
  readonly oldest: number;
  /** The newest one that anybody outside can have. */
  readonly released: number;
  /** The file that has all three. */
  readonly numbers: string;
  readonly parts: { readonly [name: string]: Part };
  /** What another contract promises already. Here it counts as anything. */
  readonly apart?: Schema.Top;
}

interface Api {
  readonly groups: {
    readonly [name: string]: {
      readonly endpoints: {
        readonly [name: string]: Pick<
          HttpApiEndpoint.Top,
          "method" | "path" | "query" | "payload" | "success"
        >;
      };
    };
  };
}

/** The calls of an API over HTTP, by their addresses. */
export function endpointsOf(api: Api): { readonly [name: string]: Part } {
  const endpoints = Object.values(api.groups).flatMap((group) => Object.values(group.endpoints));
  return Object.fromEntries(
    endpoints.map(({ method, path, query, payload, success }) => {
      const bodies = [...payload.values()].flatMap(({ schemas }) => schemas);
      const input = Schema.Struct({
        ...(query && { query }),
        ...(bodies.length && { body: Schema.Union(bodies) }),
      });
      return [`${method} ${path}`, { input, output: Schema.Union([...success]) }];
    }),
  );
}

/** The calls of a contract that has no operations. */
export const partsOf = (groups: readonly AnyCalls[]) =>
  Object.fromEntries(
    groups
      .flatMap(({ requests }) => [...requests])
      .map(([name, { payloadSchema: input, successSchema: output }]) => [name, { input, output }]),
  );

interface Written {
  readonly number: number;
  readonly why: string;
  readonly parts: {
    readonly [name: string]: { readonly input?: Described; readonly output?: Described };
  };
}

const omitFromContract = (name: string, value: Json) =>
  (name === "description" && typeof value === "string") ||
  (name === "minimum" && value === Number.MIN_SAFE_INTEGER) ||
  (name === "maximum" && value === Number.MAX_SAFE_INTEGER);

/** How Effect writes an object without any names. */
const emptyObject = `{"not":{"type":"null"}}`;

function describe(schema: Schema.Top): Described {
  const { schema: shape, definitions } = Schema.toJsonSchemaDocument(Schema.toCodecJson(schema), {
    // Otherwise Effect leaves out what is in a record whose names have a limit, such as the fields.
    onExcessProperty: "error",
  });
  const text = JSON.stringify({ shape, names: definitions }, (name, value: Json) =>
    omitFromContract(name, value) ? undefined : value,
  ).replaceAll(emptyObject, `{"type":"object","additionalProperties":true}`);
  // SAFETY: Effect has just written it as JSON Schema.
  return JSON.parse(text) as Described;
}

/** The same with anything in place of one shape, and with the names that are still used. */
function leaveOut({ shape, names }: Described, apart: Shape): Described {
  const anything = (text: string) => text.replaceAll(JSON.stringify(apart), "{}");
  const [text, all] = [anything(JSON.stringify(shape)), anything(JSON.stringify(names))];
  const known = Object.entries<Shape>(JSON.parse(all));
  const used = new Set<string>();
  const use = (inside: string) => {
    for (const [name, named] of known) {
      if (used.has(name) || !inside.includes(JSON.stringify(refTo(name)))) continue;
      used.add(name);
      use(JSON.stringify(named));
    }
  };
  use(text);
  return {
    shape: JSON.parse(text),
    names: Object.fromEntries(known.filter(([name]) => used.has(name))),
  };
}

function describeAll({ reasons, parts, apart }: Promised): Written {
  const without = apart && describe(apart).shape;
  const inWords = (schema: Schema.Top) =>
    without ? leaveOut(describe(schema), without) : describe(schema);
  return {
    number: reasons.length,
    why: reasons.at(-1) ?? "",
    parts: Object.fromEntries(
      Object.entries(parts)
        .toSorted(([one], [other]) => (one < other ? -1 : 1))
        .map(([name, { input, output }]) => [
          name,
          { ...(input && { input: inWords(input) }), ...(output && { output: inWords(output) }) },
        ]),
    ),
  };
}

/** Each part has one line, so that a pull request shows which ones have changed. */
const textOf = ({ number, why, parts }: Written) =>
  `{\n"number": ${number},\n"why": ${JSON.stringify(why)},\n"parts": {\n${Object.entries(parts)
    .map(([name, part]) => `${JSON.stringify(name)}: ${JSON.stringify(part)}`)
    .join(",\n")}\n}\n}\n`;

/** What goes wrong if `older` asks and `newer` answers, or the other way round. */
function broken(asked: Written, answered: Written, asks: string, answers: string) {
  return Object.entries(asked.parts).flatMap(([name, part]) => {
    const other = answered.parts[name];
    if (!other) return [`${name}: ${asks} asks for it, and ${answers} doesn't have it.`];
    const inside = (what: string, problems: readonly string[]) =>
      problems.map((problem) => `${name}, ${what}${problem.replace(/^(?!:)/u, " ")}`);
    return [
      ...(part.input && other.input
        ? inside(
            "input",
            misread(part.input, other.input, { sender: asks, reader: answers, isStrict: true }),
          )
        : []),
      ...(part.output && other.output
        ? inside(
            "answer",
            misread(other.output, part.output, { sender: answers, reader: asks, isStrict: false }),
          )
        : []),
    ];
  });
}

const listed = (problems: readonly string[]) => problems.map((one) => `- ${one}\n`).join("");

/**
 * Compares a contract with what is written down of it, and says in words what would break. It throws
 * if they differ, until somebody has written the file again. For a change that breaks somebody older,
 * that only works with a higher number, or with another sentence about a number that nobody has yet.
 */
export async function keepPromise(promised: Promised) {
  const { file, asks, answers, oldest, released, numbers } = promised;
  const now = describeAll(promised);
  const text = textOf(now);
  const before = await readFile(file, "utf8");
  if (before === text) return;

  // SAFETY: `textOf` wrote it.
  const written = JSON.parse(before) as Written;
  const breaks = broken(written, now, `an older ${asks}`, `this ${answers}`);
  const nobodyHasIt = written.number > released;
  const isExplained =
    oldest > written.number ||
    (nobodyHasIt && now.why !== written.why && now.why.startsWith(written.why));
  if (breaks.length && !isExplained)
    throw new Error(
      `This change breaks a ${asks} from before it:\n${listed(breaks)}Change it so that both work, or say why in ${numbers}: ${
        nobodyHasIt
          ? `add a sentence to the last reason, because no release has the number ${written.number} yet.`
          : `add a reason, and let the oldest number be the new one. Everybody with a ${asks} from before it needs a new one.`
      } Then run tooling/e2e/scripts/build-earlier.ts.`,
    );
  if (promised.write ?? process.env["WRITE_PROMISE"]) return writeFile(file, text);
  const newer = broken(now, written, `a new ${asks}`, `an older ${answers}`);
  throw new Error(
    `${basename(file)} is older than the code. Look at what has changed, and write it again: run this test with WRITE_PROMISE=1.\n${
      breaks.length ? `This breaks a ${asks} from before it:\n${listed(breaks)}` : ""
    }${newer.length ? `This is what a new ${asks} can't do with an older ${answers}:\n${listed(newer)}` : ""}`,
  );
}
