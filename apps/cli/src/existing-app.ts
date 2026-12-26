import { findProblems, isJoined, type Problem, readApp } from "@repo/local";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Why Pakshi can't do something in an app that was there before it. */
export class AppRefused extends Schema.TaggedError<AppRefused, { readonly brand: unique symbol }>(
  "@pakshi/cli/AppRefused",
)("AppRefused", { reason: Schema.String }) {
  override get message() {
    return this.reason;
  }
}

/** Something that reads or writes the files of the app in this folder. */
export const inApp = <A>(work: (root: string) => Promise<A>) =>
  Effect.tryPromise({
    try: () => work(process.cwd()),
    catch: (error) =>
      new AppRefused({ reason: error instanceof Error ? error.message : String(error) }),
  });

/** Whether this folder has an app with a Worker of its own, and no site of Pakshi's own. */
export const isApp = inApp(isJoined);

export const readProblems = Effect.gen(function* () {
  const app = yield* inApp(readApp);
  return { app, problems: yield* inApp((root) => findProblems(root, app)) };
});

const indent = (text: string) => text.replaceAll(/^(?=.)/gmu, "   ");

/** Each one with its number, so that somebody can go through them. */
export const describeProblems = (problems: readonly Problem[]) =>
  problems
    .map(({ file, says, change }, at) =>
      [
        `${at + 1}. ${file === null ? "" : `${file}: `}${says}`,
        ...(change === null ? [] : [`\n${indent(change)}\n`]),
      ].join("\n"),
    )
    .join("\n");
