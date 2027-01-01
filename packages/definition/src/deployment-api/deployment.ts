import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

import { SiteDefinitionSchema, UsageDays, UsageReport } from "../schema.ts";
import type { LeftBehind } from "../site/left-behind.ts";
import { strictly } from "../strictly.ts";
import { AlsoFor, OnlyDeployer } from "./access.ts";
import { deployPath, staffCallPath, staffUploadPath } from "./paths.ts";
import { RecoveryOutcome, RecoveryProof, RecoveryStart, RecoveryStatus } from "./recovery.ts";
import { Succession, SuccessionResult } from "./succession.ts";

/** A webhook that Pakshi made at a payment provider and couldn't delete there. */
export const LeftWebhook = Schema.Struct({
  provider: Schema.String,
  account: Schema.String,
  url: Schema.String,
});

/** What a release would leave behind. Pakshi Cloud passes it on. */
export const LeftBehindSchema: Schema.Codec<LeftBehind> = Schema.Struct({
  values: Schema.Array(
    Schema.Struct({ place: Schema.String, entries: Schema.Int, isInside: Schema.Boolean }),
  ),
  remarks: Schema.Array(Schema.String),
  keptUntil: Schema.Int,
});

export const StudioOwnership = Schema.Struct({
  studio: Schema.String,
  ownership: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

export const FirstOwner = Schema.Struct({
  email: Schema.String,
  replace: Schema.NullOr(Schema.String),
  hosted: Schema.NullOr(StudioOwnership),
});
const invitation = { id: Schema.String, expiresAt: Schema.Int };
export const FirstOwnerResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("initialized") }),
  Schema.Struct({ status: Schema.Literal("pending"), ...invitation }),
  Schema.Struct({ status: Schema.Literal("queued"), ...invitation }),
  Schema.Struct({ status: Schema.Literal("handoff"), ...invitation, url: Schema.String }),
]);

const Link = Schema.Struct({ url: Schema.String, expiresAt: Schema.Int });

/**
 * Something of which Pakshi has given up some jobs. Whoever deploys may not know the visitors, so it
 * has no sentence from an error.
 */
export const GivenUp = Schema.Struct({
  /** Such as "event:order.paid:Send the ticket", or the name of a job of Pakshi. */
  what: Schema.String,
  count: Schema.Int,
  /** When the first and the last of them failed. */
  since: Schema.Int,
  at: Schema.Int,
  /** Finds what the logs have about the last one. */
  request: Schema.NullOr(Schema.String),
});
export type GivenUp = typeof GivenUp.Type;

const deployment = HttpApiGroup.make("deployment")
  .add(
    HttpApiEndpoint.get("status", "/status", {
      success: Schema.Struct({
        version: Schema.String,
        /** The formats of a definition that this version can work with. */
        accepts: Schema.Struct({ oldest: Schema.Int, newest: Schema.Int }),
        /** `null` before the first release is live. */
        live: Schema.NullOr(Schema.Int),
        /** Cloudflare's ID of the version of the Runtime Worker that the object runs. `null` on a computer. */
        worker: Schema.NullOr(Schema.String),
        /** Older shells cannot attest which versions enforce staffScope. */
        staffScope: Schema.optionalKey(
          Schema.Struct({
            required: Schema.Boolean,
            capable: Schema.Array(Schema.String),
          }),
        ),
        /** The versions of the Runtime that the site's object has, and the one that visitors get. */
        runtimes: Schema.Struct({ live: Schema.String, all: Schema.Array(Schema.String) }),
        /**
         * All releases that Pakshi keeps, and the version of the Runtime that each has. `null` if that
         * isn't there any more, and then the release gets the live one.
         */
        releases: Schema.Array(
          Schema.Struct({ release: Schema.Int, version: Schema.NullOr(Schema.String) }),
        ),
      }),
    }),
    HttpApiEndpoint.post("usage", "/usage", {
      payload: Schema.Struct({ days: UsageDays }),
      success: UsageReport,
    }),
    /** What Pakshi has given up, for whoever built the site. */
    HttpApiEndpoint.get("problems", "/problems", {
      success: Schema.Struct({ problems: Schema.Array(GivenUp) }),
    }),
    /** Gives visitors this version of the Runtime, or another one that the object has. */
    HttpApiEndpoint.post("switchRuntime", "/runtime", {
      payload: Schema.Struct({ to: Schema.String }),
      success: Schema.Struct({ live: Schema.String }),
    }),
    /** Which saved values of the live release a definition doesn't use. It changes nothing. */
    HttpApiEndpoint.post("leftBehind", "/left-behind", {
      payload: SiteDefinitionSchema,
      success: LeftBehindSchema,
    }),
    /** Makes the database fit a definition and stores it. The live release goes on as before. */
    HttpApiEndpoint.post("prepare", "/prepare", {
      payload: SiteDefinitionSchema,
      success: Schema.Struct({ release: Schema.Int }),
    }),
    HttpApiEndpoint.post("activate", "/activate", {
      payload: Schema.Struct({ release: Schema.Int }),
      success: Schema.Struct({ live: Schema.Int }),
    }),
    /**
     * Leaves the site's jobs and schedules alone until a release goes live again. Nothing gets lost,
     * and payment companies can still tell what happened.
     */
    HttpApiEndpoint.post("rest", "/rest"),
    /**
     * Takes away what Pakshi made at other companies for this site, before the site is deleted.
     * Another activation makes it again. Answers with what stays.
     */
    HttpApiEndpoint.post("disconnect", "/disconnect", {
      success: Schema.Struct({ webhooks: Schema.Array(LeftWebhook) }),
    }),
    /**
     * Gives the site another key for what it signs. Everybody has to sign in again, and staff
     * connect their authenticator app again.
     */
    HttpApiEndpoint.post("renewKey", "/key", {
      /** Only the rewind itself renews it while the records are from an earlier time. */
      payload: Schema.Struct({ duringRewind: Schema.Boolean }),
    }),
    HttpApiEndpoint.post("previewStudio", "/preview-studio", {
      payload: Schema.Struct({ email: Schema.String }),
      success: Schema.Struct({ url: Schema.String }),
    }),
    HttpApiEndpoint.post("succession", "/studio-succession", {
      payload: Schema.Struct({ studio: Schema.String, request: Succession }),
      success: SuccessionResult,
    }),
    /** Only for a standalone site, whose Runtime checks the administrator with Cloudflare itself. */
    HttpApiEndpoint.get("recovery", "/studio-recovery", { success: RecoveryStatus }),
    /** Changes nothing yet. The address asks Cloudflare to confirm this decision once. */
    HttpApiEndpoint.post("startRecovery", "/studio-recovery/start", {
      payload: RecoveryStart,
      success: Schema.Struct({ authorize: Schema.String, expiresAt: Schema.Int }),
    }),
    HttpApiEndpoint.post("confirmRecovery", "/studio-recovery/confirm", {
      payload: RecoveryProof,
      success: RecoveryOutcome,
    }),
    HttpApiEndpoint.post("inviteFirstOwner", "/first-owner", {
      payload: FirstOwner,
      success: FirstOwnerResult,
    }),
    HttpApiEndpoint.post("advanceOwnership", "/studio-ownership", {
      payload: StudioOwnership,
    }),
    /** Removes staff from this site. Removing the final owner leaves setup closed. */
    HttpApiEndpoint.post("removeStaff", "/staff/remove", {
      payload: Schema.Struct({ emails: Schema.Array(Schema.String) }),
      success: Schema.Struct({
        removed: Schema.Array(Schema.String),
        hasOwner: Schema.Boolean,
        /** Who is still there and may be the same person as `of`: invited by them, or in their mailbox. */
        staying: Schema.Array(
          Schema.Struct({
            email: Schema.String,
            of: Schema.String,
            why: Schema.Literals(["invited", "mailbox"]),
          }),
        ),
      }),
    }),
    /** A link with which somebody signs in on the site, before its emails can bring a code. */
    HttpApiEndpoint.post("linkForAccount", "/sign-in", {
      payload: Schema.Struct({ email: Schema.String }),
      success: Link,
    }),
    /** How many people have a passkey. Each works only at the address of the site where it was made. */
    HttpApiEndpoint.get("countPasskeys", "/passkeys", {
      success: Schema.Struct({ people: Schema.Int }),
    }),
    /** On Pakshi Cloud, opens a page of the site that no visitor gets yet. */
    HttpApiEndpoint.get("openCandidate", "/candidate", {
      query: { path: Schema.String },
      success: Schema.Struct({
        status: Schema.Int,
        /** `null` if the site didn't say. */
        version: Schema.NullOr(Schema.String),
        text: Schema.String,
      }),
    }),
  )
  .prefix(deployPath)
  .middleware(OnlyDeployer);

const Texts = Schema.Array(Schema.String);

/** What the modules of a Runtime say about copying their tables. */
const BackupRules = Schema.Struct({
  without: Texts,
  files: Texts,
  afterwards: Texts,
  withoutKey: Texts,
});
export type BackupRules = typeof BackupRules.Type;

/** The number of migrations of each module. */
export const Migrations = Schema.Record(Schema.String, Schema.Int);

export const BackupSource = Schema.Struct({
  version: Schema.String,
  migrations: Migrations,
  rules: BackupRules,
});

export const AboutRuntime = Schema.Struct({
  ...BackupSource.fields,
  // An empty destination can restore modules that it hasn't installed yet.
  supported: Schema.Struct({ migrations: Migrations, without: Texts }),
});

export const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const FileReceipt = Schema.Struct({
  key: Schema.String,
  bytes: Schema.Int,
  sha256: Schema.NullOr(Sha256),
});

const backup = HttpApiGroup.make("backup")
  .add(
    HttpApiEndpoint.get("about", "/backup", {
      success: AboutRuntime,
    }).annotate(AlsoFor, ["backup", "restore"]),
    HttpApiEndpoint.get("erased", "/backup/erased", {
      query: Schema.optionalKey(
        Schema.Struct({ restore: Schema.optionalKey(Schema.Literal("true")) }),
      ),
      success: Schema.Struct({
        source: Schema.NullOr(Schema.String),
        staffRevision: Schema.NullOr(Sha256),
        accessRevision: Schema.NullOr(Sha256),
        blockRevision: Schema.optionalKey(Schema.NullOr(Sha256)),
        accounts: Texts,
        files: Texts,
      }),
    }).annotate(AlsoFor, ["backup", "erasures"]),
    /** The files that the site's records name now, each with its size. */
    HttpApiEndpoint.get("listFiles", "/backup/files", {
      success: Schema.Array(Schema.Struct({ key: Schema.String, bytes: Schema.Int })),
    }).annotate(AlsoFor, ["backup"]),
    /** The receipts for the requested keys that exist in the destination bucket. */
    HttpApiEndpoint.post("knownFiles", "/files/known", {
      payload: Texts,
      success: Schema.Array(FileReceipt),
    }).annotate(AlsoFor, ["restore"]),
    /** Answers with the bytes of the file, or with 410 if the bucket doesn't have it. */
    HttpApiEndpoint.get("readFile", "/file", { query: { key: Schema.String } }).annotate(AlsoFor, [
      "backup",
    ]),
    /** Creates a file or returns the receipt for the object already there. */
    HttpApiEndpoint.put("writeFile", "/file", {
      query: { key: Schema.String, sha256: Sha256 },
      success: FileReceipt,
    }).annotate(AlsoFor, ["restore"]),
  )
  .prefix(deployPath)
  .middleware(OnlyDeployer);

const Value = Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]));

/** A moment that the database can go back to. Cloudflare keeps them for 30 days. */
const Moment = Schema.Struct({ bookmark: Schema.String });

/**
 * The site's database, which only its object can open. A command that fills it or takes it back
 * asks here. A key for a backup can't, because it may only read.
 */
const database = HttpApiGroup.make("database")
  .add(
    /** Runs all statements as one transaction, and gives the rows of each as lists of values. */
    HttpApiEndpoint.post("ask", "/database", {
      payload: Schema.Struct({
        batch: Schema.Array(
          Schema.Struct({ sql: Schema.String, params: Schema.optionalKey(Schema.Array(Value)) }),
        ),
      }),
      success: Schema.Array(Schema.Array(Schema.Array(Value))),
    }).annotate(AlsoFor, ["restore"]),
    /** The moment of now, with its time in milliseconds: to come back to, or for a copy of it. */
    HttpApiEndpoint.get("now", "/database/now", {
      success: Schema.Struct({
        ...Moment.fields,
        at: Schema.Int,
        /** What hasn't finished yet, so that the records of this moment aren't whole. */
        unfinished: Schema.NullOr(Schema.Literals(["restore", "rewind"])),
        /** Names the key that the site signs with, and says nothing about it. */
        key: Schema.String,
      }),
    }).annotate(AlsoFor, ["backup"]),
    /** The moment of a time. It answers 410 for a time that the database has no history of. */
    HttpApiEndpoint.get("momentAt", "/database/moment", {
      query: { at: Schema.FiniteFromString },
      success: Moment,
    }),
    /**
     * Takes the whole database to a moment. The object starts again with it. `wayBack` is the state
     * of today, if the other one is earlier. The site is then closed until a command opens it.
     */
    HttpApiEndpoint.post("goTo", "/database/go", {
      payload: Schema.Struct({
        ...Moment.fields,
        wayBack: Schema.NullOr(Schema.Struct({ ...Moment.fields, at: Schema.Int })),
      }),
    }),
  )
  .prefix(deployPath)
  .middleware(OnlyDeployer);

/**
 * For `pakshi import`, which brings content and its files from another website. It asks what Studio
 * asks, so `@repo/staff-client` knows the messages and the answers.
 */
const importing = HttpApiGroup.make("importing")
  .add(
    HttpApiEndpoint.post("call", staffCallPath).annotate(AlsoFor, ["import"]),
    HttpApiEndpoint.put("uploadPart", staffUploadPath, {
      params: { id: Schema.String, number: Schema.String },
    }).annotate(AlsoFor, ["import"]),
  )
  .prefix(deployPath)
  .middleware(OnlyDeployer);

/** Everything that a command or Pakshi Cloud asks a Runtime. */
export const DeploymentApi = HttpApi.make("deployment")
  .add(deployment, backup, database, importing)
  .annotate(HttpApi.PayloadParseOptions, strictly);
