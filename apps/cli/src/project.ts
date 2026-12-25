import { AccountId, listAccounts, SiteName } from "@repo/deploy";
import { Prompt } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";

import { AsJson } from "./output.ts";

const file = "pakshi.json";

export class NoSiteHere extends Schema.TaggedError<NoSiteHere, { readonly brand: unique symbol }>(
  "@pakshi/cli/NoSiteHere",
)("NoSiteHere", {}) {
  override get message() {
    return "This folder has no Pakshi site. Go to the folder with the site's package.json, or make a new site with `npm create pakshi`.";
  }
}

export class ProjectIncomplete extends Schema.TaggedError<
  ProjectIncomplete,
  { readonly brand: unique symbol }
>("@pakshi/cli/ProjectIncomplete")("ProjectIncomplete", { reason: Schema.String }) {
  override get message() {
    return `${this.reason} Write ${file} as {"account": "<account ID>", "name": "my-shop"}.`;
  }
}

const Project = Schema.Struct({ account: AccountId, name: SiteName });
export type Project = typeof Project.Type;

const Manifest = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

const readJson = <A>(name: string, schema: Schema.Codec<A, unknown>) =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(name)).pipe(
    Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(schema))),
  );

/** Asks which account and which name, and keeps the answers in the project. */
const askForProject = Effect.fnUntraced(function* (packageName: string) {
  const accounts = yield* listAccounts;
  const stdio = yield* Stdio.Stdio;
  if ((yield* AsJson) || !(yield* stdio.stdinIsTerminal))
    return yield* new ProjectIncomplete({
      reason: `This site has no ${file} yet. Your sign-in can use ${accounts.map(({ id, name }) => `${id} (${name})`).join(", ")}.`,
    });
  const account = yield* Prompt.run(
    Prompt.Select({
      message: "Which Cloudflare account should the site go into?",
      choices: accounts.map(({ id, name }) => ({ title: name, value: id, description: id })),
    }),
  );
  const suggestion = Option.getOrUndefined(Schema.decodeOption(SiteName)(packageName));
  const name = yield* Prompt.run(
    Prompt.String({
      message: "What should the site be called there?",
      ...(suggestion !== undefined && { default: suggestion }),
      validate: (answer) =>
        Schema.decodeEffect(SiteName)(answer).pipe(Effect.mapError(({ message }) => message)),
    }),
  );
  const project: Project = { account, name };
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(file, `${JSON.stringify(project, null, 2)}\n`);
  yield* Console.error(`Saved in ${file}. Commit it, so that others deploy the same site.`);
  return project;
});

/** The site in this folder, and where it goes. */
export const readProject = Effect.gen(function* () {
  const manifest = yield* readJson("package.json", Manifest).pipe(
    Effect.mapError(() => new NoSiteHere()),
  );
  if (!manifest.dependencies?.["pakshi"] && !manifest.devDependencies?.["pakshi"])
    return yield* new NoSiteHere();
  return yield* readJson(file, Project).pipe(
    Effect.catchTags({
      PlatformError: () => askForProject(manifest.name ?? ""),
      SchemaError: ({ message }) =>
        Effect.fail(new ProjectIncomplete({ reason: `${file} is wrong: ${message}.` })),
    }),
  );
});
