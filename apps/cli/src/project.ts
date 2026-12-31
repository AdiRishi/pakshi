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

import { consoleAddress, ConsoleOrigin, loginFile } from "./cloud/login-file.ts";
import { type CloudProject, deployKey, openWithLogin, talkingToCloud } from "./cloud/site.ts";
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
    return `${this.reason} Write ${file} as {"account": "<account ID>", "name": "my-shop", "visitors": "western-europe"}, or for Pakshi Cloud as {"origin": "https://console.example", "cloud": "my-shop"}. "visitors" is where most of them are: ${placeNames.join(", ")}. The database is made near there once, and can't be moved later.`;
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
  origin: ConsoleOrigin,
  cloud: ProjectName,
  account: Schema.optionalKey(Schema.Never),
  name: Schema.optionalKey(Schema.Never),
  ownTool: Schema.optionalKey(Schema.Never),
  // Otherwise nobody would hear that the site can't call it.
  services: Schema.optionalKey(
    Schema.Never.annotate({
      message:
        "A site on Pakshi Cloud can't be bound to other Workers, because its account isn't yours. Call the other Worker at its address, with a secret that both know",
    }),
  ),
});
const CloudSettings = Schema.Struct({
  ...OnCloud.fields,
  origin: Schema.optionalKey(ConsoleOrigin),
  cloud: Schema.optionalKey(ProjectName),
});
type Project = OwnSite | typeof OnCloud.Type;

const readDestination = Schema.decodeOption(Schema.fromJsonString(OnCloud));

export function matchesDestination(
  text: string,
  { site, name }: Pick<CloudProject, "site" | "name">,
) {
  const target = Option.getOrNull(readDestination(text));
  return target?.origin === site && target.cloud === name;
}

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

const chooseProject = Effect.fnUntraced(function* (origin?: string, wanted?: string) {
  if (Option.isSome(yield* deployKey))
    return yield* new Refused({
      reason: "Set both origin and cloud in pakshi.json before using PAKSHI_DEPLOY_KEY.",
    });
  const { site, cloud, grant } = yield* openWithLogin;
  yield* consoleAddress(origin, { site });
  if (grant && grant.project !== wanted)
    return yield* new Refused({
      reason: `This login is for ${grant.project} only. If this is its site, run \`npx pakshi link ${grant.project}\` for ${site}.`,
    });
  const projects = yield* talkingToCloud(cloud.account.projects());
  if (!projects.length || (wanted && !projects.some(({ name }) => name === wanted)))
    return yield* new Refused({
      reason: `You have no access to ${wanted ?? "a site"} on ${site}. Open ${site}/sites to accept an invitation or create a site as an organization owner. For an existing site, ask an owner for site permissions.`,
    });
  if (wanted) return { origin: site, cloud: wanted };
  if (!(yield* canAsk))
    return yield* new Refused({
      reason: `Choose a project on ${site} with \`npx pakshi link <project>\`. Available projects: ${projects.map(({ name }) => name).join(", ")}.`,
    });
  const name = yield* Prompt.run(
    Prompt.Select({
      message: `Which project on ${site} is this site?`,
      choices: projects.map(({ name }) => ({ title: name, value: name })),
    }),
  );
  return { origin: site, cloud: name };
});

class ProjectChanged extends Schema.TaggedError<ProjectChanged, { readonly brand: unique symbol }>(
  "@pakshi/cli/ProjectChanged",
)("ProjectChanged", {}) {
  override get message() {
    return `${file} changed. Check the destination and run the command again.`;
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
const saved = (project: Project) => {
  const destination = "origin" in project ? `${project.cloud} on ${project.origin}` : project.name;
  return Console.error(
    `Saved ${destination} in ${file}. Commit it so others deploy the same site.`,
  );
};

export const saveNewProject = Effect.fnUntraced(function* (project: Project) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(file, projectText(project), { flag: "wx" });
  yield* saved(project);
});

export const stageProject = Effect.fnUntraced(function* (site: Project, source: ProjectSource) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({
    directory: path.resolve("."),
    prefix: ".pakshi-",
  });
  const staged = path.join(directory, file);
  const mode = source === null ? undefined : (yield* fs.stat(file)).mode;
  yield* fs.writeFileString(staged, projectText({ ...source?.fields, ...site }), {
    mode,
  });
  const check = Effect.gen(function* () {
    if ((yield* currentProject) !== (source?.text ?? null)) return yield* new ProjectChanged();
  });
  const save = Effect.gen(function* () {
    yield* check;
    if (source === null) yield* fs.link(staged, file);
    else yield* fs.rename(staged, file);
    yield* saved(site);
  });
  return { directory, check, save };
});

const askForProject = Effect.fnUntraced(function* (packageName: string) {
  const login = yield* loginFile.optional;
  if (login?.grant)
    return yield* new Refused({
      reason: `This login is for ${login.grant.project} only. If this is its site, write {"origin":"${login.site}","cloud":"${login.grant.project}"} in ${file}.`,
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
  return isOnCloud ? yield* chooseProject() : yield* askForOwnSite(packageName);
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

// `pakshi add` can record the app's release process before it knows the account.
const AppWithoutAccount = Schema.Struct({
  ...OwnSite.fields,
  ownTool: Schema.Literal(true),
  account: Schema.optionalKey(Schema.Never),
});

const isHosted = ({ fields }: NonNullable<ProjectSource>) =>
  "cloud" in fields || "origin" in fields;

export const localTarget = Effect.gen(function* () {
  const source = yield* projectSource;
  if (!source) return null;
  if (isHosted(source)) return yield* Schema.decodeEffect(CloudSettings)(source.fields);
  const app = Schema.decodeUnknownOption(AppWithoutAccount)(source.fields);
  return Option.isSome(app) ? app.value : yield* Schema.decodeUnknownEffect(OwnSite)(source.fields);
});

export const missingOrigin =
  "Confirm the console with the owner and add its HTTPS origin to pakshi.json beside cloud.";

const hostedTarget = Effect.fnUntraced(function* (
  source: NonNullable<ProjectSource>,
  project?: string,
) {
  const { origin, cloud } = yield* Schema.decodeEffect(CloudSettings)(source.fields);
  if (!origin) return yield* new Refused({ reason: missingOrigin });
  if (project && cloud && project !== cloud)
    return yield* new Refused({
      reason: `You requested ${project}. This folder is for ${cloud} on ${origin}. Check pakshi.json.`,
    });
  return { origin, cloud };
});

const wrongProject = ({ message }: Schema.SchemaError) =>
  Effect.fail(new ProjectIncomplete({ reason: `${file} is wrong: ${message}.` }));

export const configuredConsole = Effect.fnUntraced(
  function* (project: string | undefined) {
    const source = yield* projectSource;
    if (!source || !isHosted(source)) return undefined;
    return (yield* hostedTarget(source, project)).origin;
  },
  Effect.catchTag("SchemaError", wrongProject),
);

const completeHostedTarget = Effect.fnUntraced(function* (
  source: NonNullable<ProjectSource>,
  project?: string,
) {
  const { origin, cloud } = yield* hostedTarget(source, project);
  if (cloud && !project) return { origin, cloud };
  const site = yield* chooseProject(origin, project);
  if (!cloud) {
    const staged = yield* stageProject(site, source);
    yield* staged.save;
  }
  return site;
}, Effect.scoped);

export const linkProject = Effect.fnUntraced(function* (name: string) {
  const project = yield* Schema.decodeEffect(ProjectName)(name);
  yield* readManifest;
  const source = yield* projectSource;
  if (source) {
    if (!isHosted(source))
      return yield* new Refused({
        reason: "This folder has a standalone site. Check pakshi.json.",
      });
    return yield* completeHostedTarget(source, project);
  }
  const site = yield* chooseProject(undefined, project);
  yield* saveNewProject(site);
  return site;
});

/** The site in this folder, and where it goes. */
export const readProject = Effect.gen(function* () {
  const manifest = yield* readManifest;
  const source = yield* projectSource;
  if (!source) return { site: yield* askForProject(manifest.name ?? ""), source };
  const site = isHosted(source)
    ? yield* completeHostedTarget(source)
    : yield* Schema.decodeUnknownEffect(OwnSite)(source.fields);
  return { site, source };
}).pipe(Effect.catchTag("SchemaError", wrongProject));
