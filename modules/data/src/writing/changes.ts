import type { Problem, Stored } from "@repo/fields";
import type { Statement } from "effect/sql/Statement";

import type { Row } from "../contract/index.ts";
import type { Condition } from "../reading/scope.ts";
import type { Collection } from "../schema/layout.ts";

/** A record that doesn't exist yet, with every value that it will have. */
export interface NewRecord {
  readonly id: string;
  readonly version: string;
  readonly values: Stored;
  /** By field. Another record can have the same, and then Pakshi adds a number. */
  readonly generatedSlugs: ReadonlyMap<string, string>;
  readonly accountId: string | null;
  readonly paymentId: string | null;
  /** Somebody is paying for it, and it takes its place until then. */
  readonly hold: { readonly until: number; readonly by: string } | null;
}

/** What changes in a record that exists. */
export interface Edit {
  readonly version: string;
  readonly values: Stored;
  /** Added to what is stored, by the name of a number field. */
  readonly add: ReadonlyMap<string, number>;
  /** Whom the record belongs to from now on. Without it, that stays. */
  readonly accountId?: string | null;
  /** What it changes, for the rules that look at that, with `accountId` among them. */
  readonly fields: readonly string[];
}

/** Which record a change is about. Without `account` it can belong to anybody. */
export interface Target {
  readonly where: Condition;
  readonly account: string | null;
}

/** One change, checked and ready to become statements. */
export type Change = { readonly collection: Collection } & (
  | {
      readonly change: "create";
      readonly files: readonly Statement<object>[];
      readonly record: NewRecord;
      /** The account of a visitor who writes only what is their own. */
      readonly mine: string | null;
    }
  | {
      readonly change: "update";
      readonly files: readonly Statement<object>[];
      readonly target: Target & { readonly id: string };
      readonly condition: Condition | null;
      readonly edit: Edit;
      readonly recheck: ((before: Stored) => readonly Problem[]) | undefined;
      /** The values as somebody sent them, which can leave out a private one. */
      readonly given: Row;
    }
  | {
      readonly change: "upsert";
      readonly keyFields: readonly string[];
      /** Read back by ID because the live release can change the case of the key. */
      readonly saved: { where: Condition };
      readonly target: Target;
      readonly record: NewRecord;
      readonly edit: Edit;
      readonly given: Row;
    }
  | {
      readonly change: "delete";
      readonly target: Target;
      readonly condition: Condition | null;
      /** Goes on when there is nothing to delete. */
      readonly mayBeGone: boolean;
      /** Goes on when something points at it that would stop anybody else. */
      readonly evenIfUsed: boolean;
      /** Takes it out of the database, also if somebody deleted it before. */
      readonly forever: boolean;
      /**
       * Refuses if somebody pays for something that would go, or did after this moment. `retain` asks
       * for it, and nobody who deletes something themselves.
       */
      readonly unlessNeededSince?: number;
    }
  /** Makes a deleted one a record again. */
  | { readonly change: "bringBack"; readonly target: Target; readonly version: string }
  | { readonly change: "release"; readonly target: Target }
  | {
      /** Makes a record out of its hold, or holds it for longer. It works after the hold ran out. */
      readonly change: "keep";
      readonly id: string;
      readonly hold: NewRecord["hold"];
    }
);

export type ChangeOf<Kind extends Change["change"]> = Extract<Change, { readonly change: Kind }>;
