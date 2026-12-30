import { findProblems, type Generated, isJoined, type Problem, readApp } from "@repo/local";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AsJson } from "./output.ts";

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

// The app's config and site modules can print while loading. Keep stdout for the JSON result.
const loadConfig = Effect.fnUntraced(function* <A>(read: (root: string) => Promise<A>) {
  if (!(yield* AsJson)) return yield* inApp(read);
  return yield* inApp(async (root) => {
    const write = Object.getOwnPropertyDescriptor(process.stdout, "write");
    process.stdout.write = process.stderr.write.bind(process.stderr);
    try {
      return await read(root);
    } finally {
      if (write) Object.defineProperty(process.stdout, "write", write);
      else Reflect.deleteProperty(process.stdout, "write");
    }
  });
});

export const readWorker = loadConfig(readApp);
export const readProblems = (app: Awaited<ReturnType<typeof readApp>>) =>
  loadConfig((root) => findProblems(root, app));

export function describeGenerated({ file, status }: Generated) {
  switch (status) {
    case "created":
      return `Created ${file}.`;
    case "refreshed":
      return `Refreshed ${file}.`;
    case "unchanged":
      return `${file} is up to date.`;
  }
}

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
