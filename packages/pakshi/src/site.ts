import type { ActionDefinition, UniqueRule } from "@repo/data-contract/site";
import type { Fields, Label, References } from "@repo/fields/site";
import {
  settingPattern,
  settingTypes,
  type Json,
  type SettingType,
  type SettingValue,
  type SiteSettings,
} from "@repo/protocol";
import type { Connection, SiteModule } from "@repo/sdk-client";

import type { Callback } from "./callbacks.js";
import type { Problem, When } from "./conditions.js";
import {
  dataClient,
  type Collections,
  type DataClient,
  type SortKey,
  type Targets,
} from "./data.js";

type Groups<F extends Fields> = readonly (readonly (keyof F & string)[])[];

/** The first part offers the names, and the second refuses any other. */
type OrderBy<F extends Fields, Order> = {
  readonly [K in SortKey<F>]?: "asc" | "desc";
} & {
  readonly [
    K in Exclude<keyof Order, SortKey<F>>
  ]: Problem<"Order by a field with one plain value, or by createdAt or updatedAt.">;
};

/** Checks each rule in its own form, so that an error points at the part that is wrong. */
type CheckedRules<F extends Fields, Rules> = {
  readonly [Index in keyof Rules]: Rules[Index] extends { readonly when: unknown }
    ? { readonly fields: Groups<F>[number]; readonly when: When<F> }
    : Groups<F>[number];
};

interface PrivateCollection extends DefinedCollection {
  readonly publishing?: never;
  /** Only site code uses these records. Studio and the staff API leave them out. */
  readonly internal?: true;
  /** Each rule allows one record per combination of values. A missing value is exempt. */
  readonly unique?: readonly UniqueRule[];
  /** The order in which Studio opens the list, by one field. */
  readonly orderBy?: Readonly<Record<string, "asc" | "desc">>;
}

/** Drafts and published revisions, from the Content module. */
export interface PublishedCollection extends DefinedCollection {
  readonly publishing: true;
  readonly internal?: never;
}

interface DefinedCollection {
  readonly label?: Label;
  readonly fields: Fields;
  readonly indexes?: readonly (readonly string[])[];
}

type Collection = PrivateCollection | PublishedCollection;
type AnyCollections = Readonly<Record<string, Collection>>;

type AnyAnswer = string | number | boolean | readonly string[] | Readonly<Record<string, boolean>>;

/** Accepts any condition, so that TypeScript goes on to say what is wrong with it. */
interface AnyRules {
  readonly unique?: readonly (
    | readonly string[]
    | { readonly fields: readonly string[]; readonly when: Readonly<Record<string, AnyAnswer>> }
  )[];
}

/** Defines records that this site owns. `publishing: true` adds drafts and translations. */
export function collection<
  const Definition extends (Omit<PrivateCollection, "unique"> & AnyRules) | PublishedCollection,
>(
  definition: Definition & {
    readonly indexes?: Groups<Definition["fields"]>;
    readonly orderBy?: Definition extends { readonly publishing: true }
      ? never
      : OrderBy<
          Definition["fields"],
          Definition extends { readonly orderBy: infer Order } ? Order : {}
        >;
    readonly unique?: Definition extends { readonly unique: infer Rules }
      ? CheckedRules<Definition["fields"], Rules>
      : never;
  },
): Definition {
  return definition;
}

type PublishedNames<C extends AnyCollections> = {
  [Name in keyof C]: C[Name] extends { publishing: true } ? Name : never;
}[keyof C];
type Published<C extends AnyCollections> = Pick<C, PublishedNames<C>>;
type Private<C extends AnyCollections> = Omit<C, PublishedNames<C>>;
type InternalNames<C extends AnyCollections> = {
  [Name in keyof C]: C[Name] extends { internal: true } ? Name : never;
}[keyof C];

/** Lets a module type its client from the site's published collections. */
export interface PublishedClient {
  readonly collections: unknown;
  readonly client: unknown;
  /** The entry a record gets when it includes a reference, by collection. */
  readonly entries: unknown;
}

/** The module that stores collections with `publishing: true`. */
export interface PublishingModule<Typed extends PublishedClient = PublishedClient> {
  readonly id: string;
  readonly publishes: true;
  readonly typed?: Typed;
  withCollections(collections: Readonly<Record<string, PublishedCollection>>): SiteModule;
}

type Modules = Readonly<Record<string, SiteModule | PublishingModule>>;

type ModuleClient<Module, C extends AnyCollections> = Module extends {
  readonly publishes: true;
  readonly typed?: infer Typed extends PublishedClient;
}
  ? (Typed & { readonly collections: Published<C> })["client"]
  : Module extends { client(connection: Connection): infer Client }
    ? Client
    : never;

/** The entries that records can include, from whichever module publishes them. */
type EntriesOf<M extends Modules, C extends AnyCollections> = {
  [Name in keyof M]: M[Name] extends {
    readonly publishes: true;
    readonly typed?: infer Typed extends PublishedClient;
  }
    ? (Typed & { readonly collections: Published<C> })["entries"]
    : never;
}[keyof M];

declare const contract: unique symbol;

/** Declares a workflow's input and the decisions it waits for. */
export interface Workflow<
  Input extends Json = Json,
  Signals extends Readonly<Record<string, Json>> = Readonly<Record<string, Json>>,
> {
  readonly [contract]?: { readonly input: Input; readonly signals: Signals };
}

/** The code lives in `src/workflows/<name>.ts`, under the same name. */
export function workflow<
  Input extends Json = null,
  Signals extends Readonly<Record<string, Json>> = {},
>(): Workflow<Input, Signals> {
  return {};
}

type Workflows = Readonly<Record<string, Workflow>>;

export interface WorkflowRun {
  readonly id: string;
  readonly status: string;
}

type WorkflowClient<W> =
  W extends Workflow<infer Input, infer Signals>
    ? {
        /** Starts one run for this key. A repeat returns the same run. */
        start(key: string, input: Input): Promise<WorkflowRun>;
        /** Sends a decision the run waits for. */
        signal<const Type extends keyof Signals & string>(
          id: string,
          type: Type,
          payload: Signals[Type],
        ): Promise<WorkflowRun | null>;
        status(id: string): Promise<WorkflowRun | null>;
      }
    : never;

export interface SiteConfig {
  /** Where the business is, such as `Europe/London`. */
  readonly timeZone?: string;
  /** The names and types of the values that the site's own code needs. Never the values. */
  readonly settings: SiteSettings;
  /** Records the Data module stores. */
  readonly collections: Collections;
  /** Collections with `publishing: true`, which records can point at. */
  readonly published: Targets["published"];
  readonly modules: Readonly<Record<string, SiteModule>>;
  readonly workflows: readonly string[];
  readonly callbacks: readonly Callback<never>[];
}

export type Site<
  C extends AnyCollections,
  M extends Modules,
  W extends Workflows,
  S extends SiteSettings,
> = Omit<SiteConfig, "collections"> & {
  /** Records the Data module stores. */
  readonly collections: Private<C>;
  readonly [contract]?: {
    readonly collections: C;
    readonly modules: M;
    readonly workflows: W;
    readonly settings: S;
  };
};

type ClientOf<
  C extends AnyCollections,
  M extends Modules,
  W extends Workflows,
  S extends Readonly<Record<string, string>>,
> = {
  readonly [Name in keyof M & string]: ModuleClient<M[Name], C>;
} & {
  /** Records the site owns. Your code decides who may see each one. */
  readonly data: DataClient<Private<C>, EntriesOf<M, C>>;
  readonly workflows: { readonly [Name in keyof W]: WorkflowClient<W[Name]> };
  /** The operator's values. Keep them on the server and out of anything a page receives. */
  readonly settings: {
    readonly [Name in keyof S]: S[Name] extends SettingType
      ? SettingValue<S[Name]>
      : Problem<"Write `as const` after the definition, so that TypeScript keeps the setting's type.">;
  };
  /**
   * Counts a call by this visitor under a name such as "book". `false` after about 20 in a
   * minute. Needs the visitor's `address` in `createClient`, and throws without one.
   */
  limit(name: string): Promise<boolean>;
  /**
   * The site's main address, such as "https://example.com", for a link in an email. It is the same
   * in a job, a workflow and a staff action.
   */
  url(): Promise<string>;
};

/** The part `Key` of a definition, or nothing if the site leaves it out. */
type Part<Definition, Key extends string, Kind> =
  Definition extends Readonly<Record<Key, infer Given extends Kind>> ? Given : {};

/**
 * Everything server code can do with this site, as in `Client<typeof config>`. Code that
 * `pakshi.config.ts` itself imports can't use that type, because it would depend on itself. It
 * uses `Client<typeof definition>`, with the object that `defineSite` takes first.
 */
export type Client<Config> =
  Config extends Site<infer C, infer M, infer W, infer S>
    ? ClientOf<C, M, W, S>
    : ClientOf<
        Part<Config, "collections", AnyCollections>,
        Part<Config, "modules", Modules>,
        Part<Config, "workflows", Workflows>,
        Part<Config, "settings", Readonly<Record<string, string>>>
      >;

/**
 * A published entry can only point at other published entries. Records that staff see cannot
 * point at internal ones, which Studio could neither name nor offer.
 */
type Valid<C extends AnyCollections> = {
  readonly [Name in keyof C]: {
    readonly fields: {
      readonly [K in References<C[Name]["fields"]>]: {
        readonly collection: Name extends PublishedNames<C>
          ? PublishedNames<C>
          : Name extends InternalNames<C>
            ? keyof C
            : C[Name]["fields"][K] extends { internal: true }
              ? keyof C
              : Exclude<keyof C, InternalNames<C>>;
      };
    };
  };
};

function dataModule(
  collections: Collections,
  published: Targets["published"],
): SiteModule & {
  readonly runtime: string;
  readonly options: { readonly collections: Collections; readonly published: readonly string[] };
} {
  return {
    id: "data",
    runtime: "@pakshi/data-runtime",
    options: { collections, published: Object.keys(published) },
    client: (connection) => dataClient(connection, { collections, published }),
  };
}

type Declared = Record<string, Record<string, ActionDefinition>>;

function declaredActions(callbacks: readonly Callback<never>[], records: Collections) {
  const declared: Declared = {};
  for (const { action } of callbacks) {
    if (!action) continue;
    const { collection, name, label, record, input, confirm, when } = action;
    if (!Object.hasOwn(records, collection))
      throw new Error(
        `The action ${name} needs a collection. ${collection} is not in this site's records.`,
      );
    declared[collection] = {
      ...declared[collection],
      [name]: {
        label,
        ...(confirm && { confirm }),
        ...(when && { when }),
        ...(!record && { record }),
        ...(Object.keys(input).length && { input }),
      },
    };
  }
  return declared;
}

function withZone(callback: Callback<never>, siteZone: string | undefined): Callback<never> {
  const { schedule } = callback;
  if (!schedule) return callback;
  const { timeZone = siteZone } = schedule;
  if (timeZone === undefined)
    throw new Error(
      `The schedule ${schedule.name} needs a time zone. Set timeZone in defineSite, such as "Europe/London".`,
    );
  return { ...callback, schedule: { ...schedule, timeZone } };
}

export function defineSite<
  const M extends Modules = {},
  const C extends AnyCollections = {},
  const W extends Workflows = {},
  const S extends SiteSettings = {},
>(
  definition: {
    readonly collections?: C & Valid<C>;
    /** Your name for each module in the SDK, such as `site.forms`. */
    readonly modules?: M;
    readonly workflows?: W;
    /**
     * Where the business is, such as `Europe/London`. Studio shows and reads every time in this
     * zone, and schedules follow it.
     */
    readonly timeZone?: string;
    /** What this site's own code needs from its operator, such as `{ SMS_KEY: "text" }`. */
    readonly settings?: S;
  },
  callbacks?: readonly Callback<Client<Site<NoInfer<C>, NoInfer<M>, NoInfer<W>, NoInfer<S>>>>[],
): Site<C, M, W, S>;
export function defineSite(
  {
    collections = {},
    modules = {},
    workflows = {},
    settings = {},
    timeZone,
  }: {
    readonly collections?: AnyCollections;
    readonly modules?: Modules;
    readonly workflows?: Workflows;
    readonly settings?: SiteSettings;
    readonly timeZone?: string;
  },
  callbacks: readonly Callback<never>[] = [],
): SiteConfig {
  for (const [name, type] of Object.entries(settings)) {
    if (!settingPattern.test(name))
      throw new Error(`Write settings.${name} in capitals, such as SMS_KEY.`);
    if (!settingTypes.includes(type))
      throw new Error(
        `settings.${name} has the type "${type}". Use text, url, integer or boolean. Every value is kept as a secret.`,
      );
  }
  const published: Record<string, PublishedCollection> = {};
  const records: Record<string, Collections[string]> = {};
  for (const [name, entry] of Object.entries(collections)) {
    if (entry.publishing) published[name] = entry;
    else records[name] = entry;
  }
  const actions = declaredActions(callbacks, records);
  const installed: Record<string, SiteModule> = {};
  // Studio's navigation follows this order, and the site writes its collections first.
  if (Object.keys(records).length)
    installed.data = dataModule(
      Object.fromEntries(
        Object.entries(records).map(([name, entry]) => [
          name,
          { ...entry, ...(actions[name] && { actions: actions[name] }) },
        ]),
      ),
      published,
    );
  for (const [name, module] of Object.entries(modules)) {
    if (["data", "workflows", "settings", "limit", "url"].includes(name))
      throw new Error(`Choose another name for modules.${name}. The SDK uses it.`);
    installed[name] = "publishes" in module ? module.withCollections(published) : module;
  }
  const [first] = Object.keys(published);
  if (first && !Object.values(modules).some((module) => "publishes" in module))
    throw new Error(`${first} has publishing: true. Add content() to modules.`);
  return {
    collections: records,
    published,
    modules: installed,
    workflows: Object.keys(workflows),
    callbacks: callbacks.map((callback) => withZone(callback, timeZone)),
    settings,
    ...(timeZone !== undefined && { timeZone }),
  };
}
