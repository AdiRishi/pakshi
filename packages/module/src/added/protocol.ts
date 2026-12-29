import type { SiteDefinition } from "@repo/definition";
import type { Json, WireRefusal } from "@repo/definition/wire";

import type { FailedWork, Noticed, Waiting } from "../attention/attention.ts";
import type { BackupRules } from "../backup.ts";
import type { SiteStorage } from "../database/database.ts";
import type { Migrations } from "../database/migrations.ts";
import type { Schedule } from "../jobs/schedule.ts";
import type { AboutOperation } from "../operations/operation.ts";
import type { Call } from "./services.ts";

/*
 * What crosses between the Runtime and the modules of other authors. A site is built with them, so
 * they have their own version of this package and of Effect, and an operator can change the Runtime
 * without building the site again. That is why there is only plain data here, and functions that take
 * and give it. Both sides are in the site's object, beside the same database.
 */

/**
 * The value itself if nothing had to wait. A transaction can't wait, so what runs in one has to
 * answer like that.
 */
export type Now<Value> = Value | Promise<Value>;

/** A failure that nobody expected is thrown. */
export type PlainAnswer =
  | { readonly ok: Json }
  | { readonly refused: WireRefusal }
  /** It would have had to wait inside a transaction. Nothing of it goes on. */
  | { readonly waited: true };

/** A statement with the values for its question marks. */
export type PlainStatement = readonly [text: string, values: readonly unknown[]];

/** One request, one job or one hook, and what the module can ask for meanwhile. */
export interface PlainCall extends Omit<Call["Service"], "extension"> {
  readonly now: () => number;
  /** A transaction is open, so nothing can wait. */
  readonly isInside: boolean;
  /** Asks another module, which then acts for the business. */
  readonly ask: (
    operation: string,
    input: Json,
    how: { readonly isInside: boolean },
  ) => Now<PlainAnswer>;
  readonly saveJob: (
    name: string,
    payload: Json,
    timing: { readonly key?: string; readonly at?: number },
  ) => PlainStatement;
}

/** What stays the same while the site's object is awake. */
export interface AddedHost {
  readonly storage: SiteStorage;
  /** Where visitors open the site. */
  readonly address: string;
}

/** What a module does, each for one call. */
export interface StartedModule {
  readonly answer: (operation: string, input: Json, call: PlainCall) => Now<PlainAnswer>;
  readonly runJob: (name: string, payload: Json, call: PlainCall) => Now<PlainAnswer>;
  /** At the hook of another module. */
  readonly join: (hook: string, input: Json, call: PlainCall) => Now<PlainAnswer>;
  readonly waits: (call: PlainCall) => Now<readonly Waiting[]>;
  readonly attention: (call: PlainCall) => Now<readonly Noticed[]>;
  /** One of its pages. */
  readonly show: (request: Request, call: PlainCall) => Promise<Response>;
}

/** What the Runtime knows about a module without starting it. */
export interface AddedModule {
  readonly id: string;
  readonly migrations: Migrations;
  readonly operations: readonly (AboutOperation & {
    readonly name: string;
    /** A staff action checks what Studio will show without running its handler. */
    readonly checkInput?: (input: Json) => Promise<WireRefusal | null>;
  })[];
  readonly jobs: readonly { readonly name: string; readonly payloadVersion: string }[];
  readonly hooks: readonly { readonly hook: string; readonly after: readonly string[] }[];
  readonly backup: BackupRules | null;
  readonly has: {
    readonly pages: boolean;
    readonly waits: boolean;
    readonly attention: boolean;
  };
  readonly explainJob: ((name: string, payload: Json) => FailedWork) | null;
  readonly schedules: (site: SiteDefinition) => readonly Schedule[];
  readonly start: (host: AddedHost) => StartedModule;
  /** Earlier builds have only `start`, which supplies a network client. */
  readonly startInPreview?: (host: AddedHost) => StartedModule;
}

/** The default export of the file with the modules that a site added. */
export interface Added {
  readonly protocol: number;
  readonly modules: readonly AddedModule[];
}
