import type { Label } from "@repo/fields/site";
import type { JsonObject } from "@repo/protocol";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import type { Database } from "./database.js";
import type { Files } from "./files.js";
import type { Images } from "./images.js";
import { decodeInput } from "./input.js";
import type { InvocationServices } from "./invocation.js";
import type { JobHandler, Jobs, Schedule } from "./jobs.js";
import type { Limiter } from "./limiter.js";
import type { Operation, RequestHandler, StaffOperation, StaffRequest } from "./operation.js";
import type { Secrets } from "./secrets.js";
import type { Environment, Site } from "./site.js";
import type { Staff } from "./staff.js";
import type { StudioEntry } from "./studio.js";

/** Available to every module. */
export type CoreServices =
  | Database
  | Files
  | Images
  | Jobs
  | Limiter
  | Secrets
  | Site
  | Staff
  | Environment;

/** Stops a release before it goes live. Name the setting or field and how to fix it. */
export class InvalidRelease extends Schema.TaggedError<
  InvalidRelease,
  { readonly brand: unique symbol }
>()("InvalidRelease", {
  message: Schema.String,
}) {}

export interface ModuleHandlers<Permission extends string = string> {
  /** Called by the site's server code. */
  readonly site?: Readonly<Record<string, Operation>>;
  /** Called by Studio, the CLI and custom staff apps. */
  readonly staff?: Readonly<Record<string, StaffOperation<Permission>>>;
  /** Called at `/api/<module>/<name>` with any method, beside the operations in `staff`. */
  readonly staffHttp?: Readonly<Record<string, StaffRequest<Permission>>>;
  /** Requests the site passes on whole, such as an upload or a file. */
  readonly http?: RequestHandler;
  /** Public addresses for other services, at `/webhooks/<module>/<name>`. Verify the sender. */
  readonly webhooks?: Readonly<Record<string, RequestHandler>>;
  readonly jobs?: readonly JobHandler[];
  readonly schedules?: readonly Schedule[];
  /**
   * What needs a person, such as a payment without an answer. It runs every minute for each
   * member who sees Activity, so make it one small query of the module's own tables. Leave out
   * failed jobs, because the Runtime reports those of every module.
   */
  readonly health?: Effect.Effect<readonly Problem[], Error, InvocationServices>;
  /** Pages and screens for staff, in the order of the navigation. */
  readonly studio?: readonly StudioEntry<Permission>[];
  /**
   * Checks that stored data suits this release and returns the additive change to make.
   * The Runtime installs every module's migrations, then runs every check, and only then
   * applies the changes the checks returned. `hides` is true when stored data may disappear from
   * view, because this release has run here before. Whatever a release in `shown` shows has to stay
   * even then, because people may have written it since. `shown` holds the module's options in each.
   * `live` holds the module's options in the release that visitors see now, if there is one.
   * `given` holds the full names of the settings that the operator sets with this deployment,
   * such as `PAKSHI_VAULT_TOKEN`, so a module can try a new key while the old one is still live.
   * It is null in a check that must not reach anything, such as the CLI's on the operator's machine.
   */
  readonly prepare?: (release: {
    readonly hides: boolean;
    readonly shown: readonly JsonObject[];
    readonly live: JsonObject | undefined;
    readonly given: readonly string[] | null;
  }) => Effect.Effect<Effect.Effect<void, Error>, Error>;
  /**
   * Does what has to wait until this release is live, such as removing an index that only an
   * earlier one needed. It runs within a minute after the switch and again before the next
   * release is prepared. After a failure it runs every minute, so it must be able to start over.
   */
  readonly settle?: () => Effect.Effect<void, Error>;
}

export interface Problem {
  /** An `operator` problem reaches staff without its message, which may name a setting. */
  readonly for: "staff" | "operator";
  readonly message: Label;
  /** Studio's address for the place where staff can fix it. It can hold the filters of a list. */
  readonly open?: `/${string}`;
}

export interface PermissionDefinition<Permission extends string = string> {
  readonly label: Label;
  /** Shown below the label on the team page. */
  readonly help?: Label;
  /** Another permission of this module that this one is useless without. */
  readonly needs?: Permission;
  /** Permissions of other modules that this work needs, such as "media.browse". */
  readonly includes?: readonly string[];
}

type Migrations = readonly (readonly [string, ...string[]])[];

type Provided<Needs extends readonly Context.Service.Any[]> = Context.Service.Identifier<
  Needs[number]
>;

interface ModuleDefinition<
  Options,
  Needs extends readonly Context.Service.Any[],
  Offers extends readonly Context.Service.Any[],
  Permission extends string,
  Handlers extends ModuleHandlers<Permission>,
> {
  /** Permanent. Tables, permissions and pending jobs refer to it. */
  readonly name: string;
  readonly options: Schema.Decoder<Options>;
  /**
   * Set this if one of the module's settings is a key that nobody may read back, or if some of
   * them only work together. Pakshi then keeps them all on the Runtime with its release, and out
   * of the site's deployment record. A release that never goes live takes its settings with it.
   * Read each one in `make`. If the operator sets one that no module reads there, the CLI refuses
   * the release. It also checks a release on the operator's machine, where a saved one is missing.
   * It leaves out a module whose `make` reads one there, and the new Runtime checks that module
   * before it goes live.
   */
  readonly runtimeOnlySettings?: boolean;
  /** Services of other modules. Read an optional one with `Effect.serviceOption`. */
  readonly needs?: Needs;
  /** Services for other modules. Their keys start with this module's name, as in "email/Email". */
  readonly provides?: Offers;
  readonly permissions?: Readonly<Record<Permission, PermissionDefinition<NoInfer<Permission>>>>;
  /** The first entry is migration 1. Append new ones and never edit an installed one. */
  readonly migrations?: Migrations;
  /**
   * Makes the tables that a backup leaves out, such as one for sessions. They run after
   * `migrations`, and again from the first one in a restored database. Each table's name starts
   * with `<module>_private_`. Only a foreign key or a trigger can name one of the other tables.
   */
  readonly privateMigrations?: Migrations;
  /**
   * SQL that selects the key in `Files` of each file the module's rows need, such as
   * `SELECT id FROM forms_uploads WHERE receipt IS NOT NULL`. A backup reports any that is missing.
   */
  readonly requiredFiles?: string;
  /**
   * SQL that selects an ID for each piece of work that cannot finish without this module, such
   * as an open payment. A release that drops the module is refused while there is any.
   */
  readonly unfinished?: string;
  /**
   * The options that a release without this module stands for. `prepare` then checks the stored
   * data against them when a release drops the module. Without this, the data stays unchecked.
   */
  readonly whenDropped?: JsonObject;
  /** Runs once for each release in a Worker isolate, so it must not do any I/O. */
  readonly make: (
    options: Options,
  ) => Effect.Effect<
    Handlers,
    InvalidRelease,
    CoreServices | Provided<NoInfer<Needs>> | Provided<NoInfer<Offers>>
  >;
}

/** A module that provides services must build them. */
type Provider<
  Options,
  Needs extends readonly Context.Service.Any[],
  Offers extends readonly Context.Service.Any[],
> = Offers extends readonly []
  ? { readonly layer?: never }
  : {
      /** Builds everything in `provides`. */
      readonly layer: (
        options: Options,
      ) => Layer.Layer<Provided<Offers>, InvalidRelease, CoreServices | Provided<Needs>>;
    };

/** A module with the settings of one release. The Runtime supplies the services. */
interface ConfiguredModule<Handlers> {
  readonly layer:
    | ((
        services: Context.Context<CoreServices>,
      ) => Effect.Effect<Context.Context<never>, InvalidRelease, Scope.Scope>)
    | null;
  readonly make: (
    services: Context.Context<CoreServices>,
  ) => Effect.Effect<Handlers, InvalidRelease>;
}

export interface RuntimeModule<Handlers extends ModuleHandlers = ModuleHandlers> {
  /** Only present in types, so a staff client can infer the module's operations. */
  readonly handlers?: Handlers;
  readonly name: string;
  readonly needs: readonly string[];
  readonly provides: readonly string[];
  readonly permissions: Readonly<Record<string, PermissionDefinition>>;
  readonly migrations: Migrations;
  readonly privateMigrations: Migrations;
  readonly requiredFiles: string | null;
  readonly unfinished: string | null;
  readonly runtimeOnlySettings: boolean;
  readonly whenDropped: JsonObject | null;
  readonly configure: (
    options: JsonObject,
  ) => Effect.Effect<ConfiguredModule<Handlers>, InvalidRelease>;
}

/** Every table a module owns starts with this, so the module's data can be found and backed up. */
export function tablePrefix(module: string) {
  return module.replaceAll("-", "") + "_";
}

function checkTables(name: string, migrations: Migrations, privateMigrations: Migrations) {
  const prefix = tablePrefix(name);
  const hidden = prefix + "private_";
  for (const sql of migrations.flat())
    if (sql.includes(hidden))
      throw new Error(`Move what ${name} does with ${hidden} tables to privateMigrations.`);
  for (const sql of privateMigrations.flat()) {
    const own = sql.replace(/\bREFERENCES\s+\w+|^\s*CREATE TRIGGER\b.*?\sON\s+\w+/gisu, "");
    const other = own.match(new RegExp(`\\b${prefix}(?!private_)\\w+`, "u"))?.[0];
    if (other)
      throw new Error(
        `Only use ${hidden} tables in the privateMigrations of ${name}, not ${other}.`,
      );
  }
  for (const sql of [...migrations, ...privateMigrations].flat()) {
    const table = /^\s*CREATE TABLE (?:IF NOT EXISTS )?["`]?(\w+)/iu.exec(sql)?.[1];
    if (table && !table.startsWith(prefix))
      throw new Error(`Start the name of ${name}'s table ${table} with "${prefix}".`);
  }
}

export function defineModule<
  Options,
  const Needs extends readonly Context.Service.Any[] = [],
  const Offers extends readonly Context.Service.Any[] = [],
  Permission extends string = never,
  Handlers extends ModuleHandlers<Permission> = ModuleHandlers<Permission>,
>(
  definition: ModuleDefinition<Options, Needs, Offers, Permission, Handlers> &
    Provider<Options, Needs, Offers>,
): RuntimeModule<Handlers> {
  const {
    name,
    options,
    layer,
    permissions,
    migrations = [],
    privateMigrations = [],
    requiredFiles,
    make,
  } = definition;
  const needs = definition.needs?.map(({ key }) => key) ?? [];
  const provides = definition.provides?.map(({ key }) => key) ?? [];
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(name))
    throw new Error(`Use lowercase letters, digits and hyphens for the module name "${name}".`);
  if (provides.some((key) => !key.startsWith(name + "/")))
    throw new Error(`Start the key of each service ${name} provides with "${name}/".`);
  checkTables(name, migrations, privateMigrations);
  const decode = decodeInput(options);
  type Services = Context.Context<CoreServices | Provided<Needs> | Provided<Offers>>;
  return {
    name,
    needs,
    provides,
    permissions: permissions ?? {},
    migrations,
    privateMigrations,
    requiredFiles: requiredFiles ?? null,
    unfinished: definition.unfinished ?? null,
    runtimeOnlySettings: definition.runtimeOnlySettings ?? false,
    whenDropped: definition.whenDropped ?? null,
    configure: (input) =>
      decode(input).pipe(
        Effect.mapError(
          ({ message }) => new InvalidRelease({ message: `Invalid ${name} settings. ${message}` }),
        ),
        Effect.map((settings) => ({
          layer: layer
            ? (services) =>
                // SAFETY: The Runtime builds a module after every module in its needs.
                Effect.provideContext(Layer.build(layer(settings)), services as Services)
            : null,
          make: (services) =>
            // SAFETY: By now the context also holds everything this module provides.
            Effect.provideContext(make(settings), services as Services),
        })),
      ),
  };
}
