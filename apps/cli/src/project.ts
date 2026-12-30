import { Refused } from "@repo/cloud-contract";
import { refuseProjectName } from "@repo/cloud-contract/project-name";
import { type Place, placeNames, places } from "@repo/definition/hosting";
import { AccountId, listAccounts, Services, SiteName } from "@repo/deploy";
import { WorkerName } from "@repo/deploy/shared";
import { Prompt } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";

import { loginFile } from "./cloud/login-file.ts";
import { openWithLogin, talkingToCloud } from "./cloud/site.ts";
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
    return `${this.reason} Write ${file} as {"account": "<account ID>", "name": "my-shop", "visitors": "western-europe"}, or for Pakshi Cloud as {"cloud": "my-shop"}. "visitors" is where most of them are: ${placeNames.join(", ")}. The database is made near there once, and can't be moved later.`;
  }
}

const Origin = Schema.String.check(
  Schema.makeFilter(
    (address) =>
      (URL.parse(address)?.protocol === "https:" && URL.parse(address)?.origin === address) ||
      "Write a whole address without a path, such as https://shop.example",
  ),
);
const OwnSite = Schema.Struct({
  account: AccountId,
  name: SiteName,
  /** Where most of them are. Without it, the database is made near whoever deploys first. */
  visitors: Schema.optionalKey(Schema.Literals(placeNames)),
  /** Other Workers of the account that the site's code can call, as in `{ "WAREHOUSE": "stock" }`. */
  services: Schema.optionalKey(Services),
  visitsWorker: Schema.optionalKey(WorkerName),
  /** Its owner deploys it with a tool of their own. `npx pakshi runtime` writes this. */
  ownTool: Schema.optionalKey(Schema.Literal(true)),
  /** Of such a site, if they aren't under workers.dev. */
  address: Schema.optionalKey(Origin),
  studio: Schema.optionalKey(Origin),
});
/** A site in its owner's Cloudflare account. */
export type OwnSite = typeof OwnSite.Type;

const ProjectName = Schema.String.check(
  Schema.makeFilter((name) => refuseProjectName(name) ?? true),
);
const OnCloud = Schema.Struct({
  cloud: ProjectName,
  // Otherwise nobody would hear that the site can't call it.
  services: Schema.optionalKey(
    Schema.Never.annotate({
      message:
        "A site on Pakshi Cloud can't be bound to other Workers, because its account isn't yours. Call the other Worker at its address, with a secret that both know",
    }),
  ),
});
/** What pakshi.json says: a site in its owner's account, or the name of a project on Pakshi Cloud. */
type Project = OwnSite | typeof OnCloud.Type;

export const ManifestFile = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

export type Manifest = typeof ManifestFile.Type;

const canAsk = Effect.gen(function* () {
  return !(yield* AsJson) && (yield* (yield* Stdio.Stdio).stdinIsTerminal);
});

const askForOwnSite = Effect.fnUntraced(function* (packageName: string) {
  const accounts = yield* listAccounts;
  if (!(yield* canAsk))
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
  const visitors = yield* Prompt.run(
    Prompt.Select<Place | null>({
      message:
        "Where are most of the site's visitors? Its database is made near them, and can't be moved later.",
      choices: [
        { title: "Where the business is, by the time zone in defineSite", value: null },
        ...placeNames.map((value) => ({ title: places[value].title, value })),
      ],
    }),
  );
  return { account, name, ...(visitors !== null && { visitors }) };
});

const askForCloudProject = Effect.gen(function* () {
  const { site, cloud } = yield* openWithLogin;
  const projects = yield* talkingToCloud(cloud.account.projects());
  if (!projects.length)
    return yield* new ProjectIncomplete({
      reason: `You have no site on Pakshi Cloud yet. Open ${new URL("/sites", site).href} to create a site if you have permission. Otherwise, ask an owner or administrator to invite you to an organization.`,
    });
  if (!(yield* canAsk))
    return yield* new ProjectIncomplete({
      reason: `This site has no ${file} yet. On Pakshi Cloud you have ${projects.map(({ name }) => name).join(", ")}.`,
    });
  const name = yield* Prompt.run(
    Prompt.Select({
      message: "Which project is this site?",
      choices: projects.map(({ name }) => ({ title: name, value: name })),
    }),
  );
  return { cloud: name };
});

class ProjectChanged extends Schema.TaggedError<ProjectChanged, { readonly brand: unique symbol }>(
  "@pakshi/cli/ProjectChanged",
)("ProjectChanged", {}) {
  override get message() {
    return `${file} changed while Pakshi prepared the Runtime. Check the file and run \`npx pakshi runtime\` again before uploading.`;
  }
}

const currentProject = FileSystem.FileSystem.use((fs) => fs.readFileString(file)).pipe(
  Effect.catchIf(
    (error) => error.reason._tag === "NotFound",
    () => Effect.succeed(null),
  ),
);

const ProjectFields = Schema.Record(Schema.String, Schema.Json);
export type ProjectSource = {
  readonly text: string;
  readonly fields: typeof ProjectFields.Type;
} | null;

const projectText = (project: Project) => `${JSON.stringify(project, null, 2)}\n`;
const saved = Console.error(`Saved in ${file}. Commit it, so that others deploy the same site.`);

export const saveNewProject = Effect.fnUntraced(function* (project: Project) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(file, projectText(project), { flag: "wx" });
  yield* saved;
});

/** Only the build sees the new settings until the Runtime is ready. */
export const stageOwnTool = Effect.fnUntraced(function* (site: OwnSite, source: ProjectSource) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({
    directory: path.resolve("."),
    prefix: ".pakshi-",
  });
  const staged = path.join(directory, file);
  const mode = source === null ? undefined : (yield* fs.stat(file)).mode;
  yield* fs.writeFileString(staged, projectText({ ...source?.fields, ...site, ownTool: true }), {
    mode,
  });
  const check = Effect.gen(function* () {
    if ((yield* currentProject) !== (source?.text ?? null)) return yield* new ProjectChanged();
  });
  const save = Effect.gen(function* () {
    yield* check;
    if (source === null) yield* fs.link(staged, file);
    else yield* fs.rename(staged, file);
    yield* saved;
  });
  return { directory, check, save };
});

const askForProject = Effect.fnUntraced(function* (packageName: string) {
  const login = yield* loginFile.optional;
  if (login?.grant)
    return yield* new Refused({
      reason: `This login is for ${login.grant.project} only. If this is its site, write {"cloud":"${login.grant.project}"} in ${file}.`,
    });
  const isOnCloud = (yield* canAsk)
    ? yield* Prompt.run(
        Prompt.Select({
          message: "Where should the site run?",
          choices: [
            { title: "In a Cloudflare account of its owner", value: false },
            { title: "On Pakshi Cloud", value: true },
          ],
        }),
      )
    : login !== null;
  return isOnCloud ? yield* askForCloudProject : yield* askForOwnSite(packageName);
});

/** The package.json of the site in this folder. */
export const readManifest = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const manifest = yield* fs.readFileString("package.json").pipe(
    Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(ManifestFile))),
    Effect.mapError(() => new NoSiteHere()),
  );
  if (!manifest.dependencies?.["pakshi"] && !manifest.devDependencies?.["pakshi"])
    return yield* new NoSiteHere();
  return manifest;
});

const projectSource = Effect.gen(function* () {
  const text = yield* currentProject;
  if (text === null) return null;
  const fields = yield* Schema.decodeEffect(Schema.fromJsonString(ProjectFields))(text);
  return { text, fields };
});

// Not a union, whose error would name the mistakes for both.
const targetOf = ({ fields }: NonNullable<ProjectSource>) =>
  Schema.decodeUnknownEffect("cloud" in fields ? OnCloud : OwnSite)(fields);

// `pakshi add` can record the app's release process before it knows the account.
const AppWithoutAccount = Schema.Struct({
  ...OwnSite.fields,
  ownTool: Schema.Literal(true),
  account: Schema.optionalKey(Schema.Never),
  cloud: Schema.optionalKey(Schema.Never),
});

export const localTarget = Effect.gen(function* () {
  const source = yield* projectSource;
  if (!source) return null;
  const app = Schema.decodeUnknownOption(AppWithoutAccount)(source.fields);
  return Option.isSome(app) ? app.value : yield* targetOf(source);
});

/** The site in this folder, and where it goes. */
export const readProject = Effect.gen(function* () {
  const manifest = yield* readManifest;
  const source = yield* projectSource;
  const site = source ? yield* targetOf(source) : yield* askForProject(manifest.name ?? "");
  return { site, source };
}).pipe(
  Effect.catchTag("SchemaError", ({ message }) =>
    Effect.fail(new ProjectIncomplete({ reason: `${file} is wrong: ${message}.` })),
  ),
);
