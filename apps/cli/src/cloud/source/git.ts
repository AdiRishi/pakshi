import { commandVersion, commandVersionHeader } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

/** Where Git says why something failed, the clearest first. Its last line often only says that it did. */
const reasons = [/\[(?:remote )?rejected\]/u, /^remote: (?!Processing )/u, /^(?:fatal|error): /u];

export class GitFailed extends Schema.TaggedError<GitFailed, { readonly brand: unique symbol }>(
  "@pakshi/cli/GitFailed",
)("GitFailed", { said: Schema.String }) {
  override get message() {
    const lines = this.said.trim().split("\n");
    const why = reasons.map((form) => lines.findLast((line) => form.test(line))).find(Boolean);
    return `Git didn't do its part. It says: ${(why ?? lines.at(-1))?.trim() || "nothing"}`;
  }
}

export class GitMissing extends Schema.TaggedError<GitMissing, { readonly brand: unique symbol }>(
  "@pakshi/cli/GitMissing",
)("GitMissing", {}) {
  override get message() {
    return "This computer has no `git` that works. Install it from https://git-scm.com.";
  }
}

type Environment = NonNullable<ChildProcess.CommandOptions["env"]>;

/** Runs `git` and gives what it prints. */
export const git = Effect.fnUntraced(
  function* (
    args: readonly string[],
    { env, input = "" }: { readonly env: Environment; readonly input?: string },
  ) {
    const spawner = yield* ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make("git", args, {
        env: { ...env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" },
        stdin: Stream.make(new TextEncoder().encode(input)),
      }),
    );
    const [printed, said, code] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.mkString(Stream.decodeText(handle.stderr)),
        handle.exitCode,
      ],
      { concurrency: "unbounded" },
    );
    if (code !== 0) return yield* new GitFailed({ said });
    return printed;
  },
  Effect.scoped,
  Effect.catchTag("PlatformError", () => Effect.fail(new GitMissing())),
);

type Setting = readonly [name: string, value: string | Redacted.Redacted];

/**
 * Git as this person has set it up, for their own rules of what it ignores. Their settings can also
 * name a program that watches the files, and a repository from somebody else can bring one along.
 */
export const theirGit = (args: readonly string[]) =>
  git(["-c", "core.fsmonitor=false", ...args], { env: process.env });

/**
 * Git with nothing but these settings. Those of this person could sign commits, run programs, or
 * replace large files by pointers to another server.
 */
export const plainGit = (settings: readonly Setting[] = []): Environment => {
  const all: readonly Setting[] = [["core.hooksPath", "/dev/null"], ["gc.auto", "0"], ...settings];
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    // In the environment, because every program on this computer can read the words of a command.
    GIT_CONFIG_COUNT: String(all.length),
    ...Object.fromEntries(
      all.flatMap(([name, value], at) => [
        [`GIT_CONFIG_KEY_${at}`, name],
        [`GIT_CONFIG_VALUE_${at}`, value],
      ]),
    ),
  };
};

/** Reaches Pakshi Cloud as whoever has this login or deploy key. */
export const gitWithLogin = (login: Redacted.Redacted) =>
  plainGit([
    ["http.extraHeader", Redacted.make(`Authorization: Bearer ${Redacted.value(login)}`)],
    ["http.extraHeader", `${commandVersionHeader}: ${commandVersion}`],
    ["http.followRedirects", "false"],
    // Refuses what is malformed in what somebody else has saved.
    ["fetch.fsckObjects", "true"],
    // In one piece, however large it is.
    ["http.postBuffer", String(100 * 1024 * 1024)],
  ]);
