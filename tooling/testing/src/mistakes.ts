import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

/*
 * A file of mistakes has one after the other, each under a line such as `// 12. A list without a
 * limit` and with `// @ts-expect-error` above the line that must fail. That comment accepts any
 * error, so a sentence of Pakshi's can turn into forty lines of TypeScript's own and nobody notices.
 * This keeps what the compiler really says, in `ERRORS.md` beside the mistakes, and fails when it
 * changes.
 */

interface Asked {
  /** The folder with the `tsconfig.json` that compiles the mistakes. */
  readonly project: string;
  /** The file of mistakes, which that project includes. */
  readonly file: string;
  /** Writes `ERRORS.md` instead of comparing with it. */
  readonly write: boolean;
}

interface Said {
  /** The line that fails. */
  readonly code: string;
  readonly first: string;
  /** The line with Pakshi's sentence, where TypeScript starts with one of its own. */
  readonly later: string | null;
}

/** A sentence of Pakshi's own, as the types carry it. */
const advice = /(?:Problem|Unavailable|TurnedOff)<["'`]|Property '"/u;
const sentence = /(?:Problem|Unavailable|TurnedOff)<(?:"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)>/u;
const heading = /^\/\/ (\d+\. .+)$/u;
/** A type as TypeScript quotes it in a message. A text inside it may have an apostrophe. */
const quoted = /'((?:"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`|[^'"`])*)'/gu;
/** About where TypeScript stops writing a type when an agent compiles. */
const longestType = 160;

/**
 * A type as an agent reads it in an ordinary folder: cut where TypeScript would stop. The check
 * compiles without TypeScript's own shortening, which ends a type at another place wherever the path
 * to the repository has another length, and cuts every type here instead. A sentence of Pakshi's that
 * begins before that place stays whole, as a text does with TypeScript. One that begins behind it is
 * cut away, and so doesn't count as said.
 */
function essenceOfType(type: string) {
  if (type.length <= longestType || /^"(?:[^"\\]|\\.)*"$/u.test(type)) return type;
  const said = sentence.exec(type);
  const end =
    said && said.index < longestType
      ? Math.max(longestType, said.index + said[0].length)
      : longestType;
  return end < type.length ? `${type.slice(0, end)}…` : type;
}

/** A line with TypeScript's own words, and of each type what `essenceOfType` keeps. */
const essenceOf = (line: string) =>
  line.replaceAll(quoted, (_, type: string) => `'${essenceOfType(type)}'`);

/** The compiler of whoever owns the project, so that the check runs without a package script. */
export function compilerOf(project: string): string {
  const here = join(project, "node_modules/.bin/tsc");
  if (existsSync(here)) return here;
  const above = dirname(project);
  if (above === project) throw new Error("Install the workspace first: no tsc was found.");
  return compilerOf(above);
}

/** What the compiler says about everything in the project, with the mistakes laid open in a copy. */
function compile({ project, file }: Asked, shown: string) {
  const copy = file.replace(/(\.tsx?)$/u, ".shown$1");
  writeFileSync(copy, shown);
  try {
    const { stdout } = spawnSync(
      compilerOf(project),
      ["-p", project, "--pretty", "false", "--noErrorTruncation"],
      { encoding: "utf8", shell: false, maxBuffer: 256 * 1024 * 1024 },
    );
    return { copy: relative(process.cwd(), copy), output: stdout.split("\n") };
  } finally {
    rmSync(copy);
  }
}

/** Fails the process with what is wrong, and returns nothing if all is as `ERRORS.md` says. */
export function checkMistakes(asked: Asked) {
  const source = readFileSync(asked.file, "utf8").split("\n");
  // An empty line keeps every other line where it was.
  const shown = source.map((line) => (line.trim() === "// @ts-expect-error" ? "" : line));
  const { copy, output } = compile(asked, shown.join("\n"));

  const elsewhere: string[] = [];
  const byMistake = new Map<number, Said[]>();
  let last: { said: Said[]; index: number } | null = null;
  for (const line of output) {
    const at = /^(.+)\((\d+),\d+\): error TS\d+: (.*)$/u.exec(line);
    if (!at) {
      const one = last?.said[last.index];
      const essence = essenceOf(line.trim());
      if (last && one && !one.later && !advice.test(one.first) && advice.test(essence))
        last.said[last.index] = { ...one, later: essence };
      else if (!last && line.trim()) elsewhere.push(line);
      continue;
    }
    const [, path = "", row = "", message = ""] = at;
    const first = essenceOf(message);
    if (path !== copy) {
      elsewhere.push(line);
      last = null;
      continue;
    }
    let title = Number(row) - 1;
    while (title > 0 && !heading.test(shown[title] ?? "")) title--;
    const said = byMistake.get(title) ?? [];
    byMistake.set(title, said);
    said.push({ code: (shown[Number(row) - 1] ?? "").trim(), first, later: null });
    last = { said, index: said.length - 1 };
  }

  const titles = shown.flatMap((line, row) => {
    const [, title] = heading.exec(line) ?? [];
    return title === undefined ? [] : [{ title, row }];
  });
  const silent = titles.filter(({ row }) => !byMistake.has(row)).map(({ title }) => title);
  if (elsewhere.length || silent.length || byMistake.has(0)) {
    for (const line of elsewhere) console.error(line);
    for (const title of silent) console.error(`This mistake compiles: ${title}`);
    if (byMistake.has(0)) console.error(`${asked.file} fails above its first mistake.`);
    process.exitCode = 1;
    return;
  }

  const count = { first: 0, later: 0, plain: 0 };
  const body = titles.flatMap(({ title, row }) => {
    const said = byMistake.get(row) ?? [];
    const [one] = said;
    if (one && advice.test(one.first)) count.first++;
    else if (one?.later) count.later++;
    else count.plain++;
    return [
      `## ${title}`,
      "",
      ...said.flatMap(({ code, first, later }) => [
        "```ts",
        code,
        "```",
        "",
        "```text",
        first,
        ...(later ? [later] : []),
        "```",
        "",
      ]),
    ];
  });
  const text = [
    "# What the compiler says about each mistake",
    "",
    `The check of the types writes this file from \`${basename(asked.file)}\`, and fails when the compiler says something else. For each mistake it has the line that fails and the first line of the compiler's answer. Where TypeScript starts with a line of its own, the line with Pakshi's sentence follows. A type is cut after ${longestType} characters, about where TypeScript stops for an agent. The check cuts it itself, because TypeScript's own place depends on the folder of the repository.`,
    "",
    `- ${titles.length} mistakes.`,
    `- ${count.first} answer with a sentence of Pakshi's in the first line.`,
    `- ${count.later} have the sentence in a later line.`,
    `- ${count.plain} are TypeScript's own message.`,
    "",
    ...body,
  ].join("\n");

  const kept = join(dirname(asked.file), "ERRORS.md");
  if (asked.write) {
    writeFileSync(kept, text);
    return;
  }
  const before = existsSync(kept) ? readFileSync(kept, "utf8") : "";
  if (before === text) return;
  const old = new Set(before.split("\n"));
  console.error(`The compiler no longer says what ${relative(process.cwd(), kept)} has:`);
  for (const line of text.split("\n"))
    if (!old.has(line) && line.trim()) console.error(`  ${line}`);
  console.error(
    `If an agent should read these lines, write the file again: add --write to the check, as in \`node ${relative(process.cwd(), process.argv[1] ?? "")} --write\`.`,
  );
  process.exitCode = 1;
}
