import { Commit } from "@repo/cloud-contract";
import { emailMeters, mostEmailsADay, workflowMeters } from "@repo/cloud-contract/limits";
import { refuseProjectName } from "@repo/cloud-contract/project-name";
import {
  type Engine,
  SearchAdministrator,
  SearchSites,
  SearchRequest,
  TrafficEdit,
  usagePageSize,
  UsageOwner,
  UsageChange,
  usageArguments,
  Wanted,
} from "@repo/cloud-projects";
import { Succession } from "@repo/definition/deployment-api";
import { UsageDays } from "@repo/definition/schema";
import { BuildId, BuildManifest, FileHash, SecretName } from "@repo/deploy/shared";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/*
 * Whatever comes into the engine. A value that ends in a path, a host or a key of the bucket can only
 * have the form that the Cloud site gives it. So nobody who takes the Cloud site over can name what
 * belongs to somebody else in the account.
 */

const PreviewId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u));
const Id = Schema.String.check(Schema.isUUID());
const Ownership = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Name = Schema.String.check(Schema.makeFilter((name) => refuseProjectName(name) ?? true));
const Project = Schema.Struct({ id: Id, name: Name });
/** A version of the Runtime, as `runtimeBuildOf` names it. */
const Version = Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+[0-9a-z.-]*$/iu));
const EmailsADay = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: mostEmailsADay }));
const Limits = Schema.Struct({
  forAll: EmailsADay,
  sites: Schema.Array(
    Schema.Struct({ projectId: Id, name: Name, emailsADay: Schema.NullOr(EmailsADay) }),
  ),
});
const Hostname = Schema.String.check(
  Schema.isPattern(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]*[a-z0-9]$/u),
);
const Secret = Schema.Struct({
  name: SecretName,
  value: Schema.String,
  reader: Schema.Literals(["site", "runtime"]),
});
/** A function of the Cloud site. */
const Callback = Schema.declare(Predicate.isFunction);
/** What the Cloud site says when the engine asks it what is wanted. */
const Answer = Schema.NullOr(Wanted);
const Names = Schema.NullOr(
  Schema.Struct({
    build: Schema.optional(BuildId),
    runtime: Schema.optional(Version),
    domain: Schema.optional(Schema.NullOr(Hostname)),
    backup: Schema.optional(Id),
  }),
);

type ChecksFor<Args extends readonly unknown[]> = {
  readonly [Index in keyof Args]: Schema.Constraint;
};
/** One check for each argument of each method. */
type Door = { readonly [Name in keyof Engine]: ChecksFor<Parameters<Engine[Name]>> };
const door = {
  converge: [
    Project,
    Schema.Struct({
      wanted: Callback,
      noteRelease: Schema.optional(Callback),
      report: Schema.optional(Callback),
    }),
  ],
  findLive: [Project],
  findFailures: [Project, Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2_000 }))],
  findRequest: [Project, Schema.String],
  readTraffic: [Schema.Array(Name).check(Schema.isMaxLength(usagePageSize))],
  changeTraffic: [Name, TrafficEdit, Callback],
  initializeMail: [Limits],
  mailAllowances: [
    Schema.Literals(emailMeters),
    SearchAdministrator,
    SearchSites,
    SearchRequest,
    Callback,
  ],
  mailWarnings: [],
  workflowWarnings: [],
  workflowAllowances: [
    Schema.Literals(workflowMeters),
    SearchAdministrator,
    SearchSites,
    SearchRequest,
    Callback,
  ],
  updateUsageOwner: [UsageOwner, UsageChange],
  suspendUnassigned: [Id],
  pausedTransfers: [],
  readSiteUsage: usageArguments,
  audioWarnings: [],
  audioAllowances: [SearchAdministrator, SearchSites, SearchRequest, Callback],
  storageWarnings: [],
  storageAllowances: [SearchAdministrator, SearchSites, SearchRequest, Callback],
  searchWarnings: [],
  searchAllowances: [SearchAdministrator, SearchSites, SearchRequest, Callback],
  readBilling: [Schema.NonEmptyString, UsageDays, Schema.Boolean],
  planDeployment: [Project, BuildManifest, Version],
  findLeftBehind: [Project, BuildId],
  offerBuild: [Project, BuildManifest, Schema.Array(BuildId)],
  listBuilds: [Project],
  uploadFile: [
    Project,
    BuildId,
    Schema.Struct({ hash: FileHash, body: Schema.instanceOf(ReadableStream) }),
  ],
  previewRuntime: [],
  putPreview: [
    Project,
    Schema.Struct({ build: BuildId, runtime: Version, until: Schema.Date }),
    Schema.Struct({ claim: Callback, note: Callback }),
  ],
  endPreview: [Project, PreviewId],
  previewLink: [Project, PreviewId, Schema.String],
  previewEmails: [Project, PreviewId, Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))],
  isNameTaken: [Name],
  setSecret: [Project, Secret],
  completeSecrets: [Project, BuildId, Schema.Array(Secret)],
  listSecrets: [Project, Schema.optional(Schema.NullOr(BuildId))],
  deleteSecret: [Project, SecretName],
  domainRecords: [Project, Schema.Struct({ hostname: Hostname, proof: Schema.String })],
  setDomain: [Project, Schema.Struct({ hostname: Hostname, proof: Schema.String })],
  removeDomain: [Project, Hostname],
  advanceOwnership: [Project, Ownership, Callback],
  succession: [Project, Succession, Callback],
  inviteFirstOwner: [
    Project,
    Schema.Struct({
      ownership: Ownership,
      email: Schema.String,
      replace: Schema.NullOr(Schema.String),
    }),
    Callback,
  ],
  openDoor: [
    Project,
    Schema.Literals(["import", "backup", "erasures", "restore"]),
    Schema.Array(Schema.String),
  ],
  closeDoors: [Project, Schema.String],
  findGivenUp: [Project],
  linkForAccount: [Project, Schema.String],
  removePeople: [
    Project,
    Schema.Struct({
      accounts: Schema.Array(Schema.String),
      emails: Schema.Array(Schema.String),
    }),
  ],
  renewKey: [Project],
  planBackup: [Project],
  exportDatabase: [Project, Schema.String],
  findMoment: [Project, Schema.Date],
  rewind: [
    Project,
    Schema.Struct({
      id: Id,
      at: Schema.Date,
      bookmark: Schema.String,
      note: Callback,
      report: Callback,
    }),
  ],
  openSource: [Project],
  checkSource: [Project, Schema.Struct({ build: BuildId, commit: Commit, origin: Schema.String })],
  findChanges: [Project, Schema.Struct({ before: Commit, after: Commit })],
  askGit: [Project, Schema.Literals(["save", "read"]), Schema.instanceOf(Request)],
  reconcile: [Schema.Array(Schema.Struct({ ...Project.fields, wanted: Wanted }))],
  findFormats: [Version],
  lastTime: [],
  noteTime: [Schema.Date],
  listRuntimes: [],
} as const satisfies Door;

const checkOf = <A>(schema: Schema.Codec<A, unknown>) =>
  Schema.decodeUnknownSync(Schema.toType(schema));

type Method = (...args: never[]) => Promise<Awaited<ReturnType<Engine[keyof Engine]>>>;
const checkWanted = checkOf(Answer);
const checkNames = checkOf(Names);

/** Checks both the initial request and the answers during a deployment. */
export function guard(engine: Engine): Engine {
  const methods: Engine = {
    ...engine,
    converge: (project, asked) =>
      engine.converge(project, {
        ...asked,
        wanted: async () => {
          const answer = await asked.wanted();
          checkNames(answer);
          return checkWanted(answer);
        },
      }),
  };
  // SAFETY: The door lists every method, and each wrapper forwards its arguments unchanged.
  return Object.fromEntries(
    Object.entries(door).map(([name, takes]) => {
      const check = checkOf(Schema.Tuple(takes));
      // SAFETY: The keys of the door are exactly those of Engine.
      const method: Method = methods[name as keyof Engine];
      const guarded: Method = async (...args) => {
        check(args);
        return method(...args);
      };
      return [name, guarded];
    }),
  ) as Engine;
}
