import type { Needs, Permission } from "@repo/definition";
import { PermissionSchema, SaidSchema, WireDate, WireMoney } from "@repo/definition/schema";
import type { Said } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Call } from "../calls/call.ts";
import type { Failure } from "../calls/failure.ts";

/** An amount stays one, so that the door of Studio can hide it. */
export const LoggedValue = Schema.Union([
  Schema.Null,
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  WireDate,
  WireMoney,
]);
export type LoggedValue = typeof LoggedValue.Type;

/** The same as the log keeps it. A name that Pakshi gave, such as that of a role, has no language yet. */
export const KeptValue = Schema.Union([LoggedValue, Schema.Struct({ $says: SaidSchema })]);
export type KeptValue = typeof KeptValue.Type;

/**
 * What a saved filter names: a permission, a collection or one of its records. Whoever may not read
 * all of it may not know the filter, nor what somebody called it.
 */
export const Named = Schema.Union([
  PermissionSchema,
  Schema.Struct({ collection: Schema.String, id: Schema.optionalKey(Schema.String) }),
]);
export type Named = typeof Named.Type;

export interface LoggedField {
  /** A text of Pakshi, or what somebody wrote. */
  readonly label: Said;
  /** What the field belongs to, if there are several of it, such as "Size: S". An erase forgets it. */
  readonly of?: string;
  readonly value: KeptValue;
  /** What somebody needs to read the value, if they may read the rest. */
  readonly needs?: Permission;
  /** What the field is about, if the label can't name it. */
  readonly entry?: { readonly collection: string; readonly id: string };
}

/** Something that staff change, as the activity log knows it at one moment. */
export interface Thing {
  /** Such as "order" or "entry". Together with `id` it says which page of Studio opens. */
  readonly kind: string;
  /** The collection of an entry. */
  readonly collection?: string;
  /** `null` for several at once. */
  readonly id: string | null;
  readonly name: Said;
  /** By a name that stays the same, so that before and after can be compared. */
  readonly fields: { readonly [name: string]: LoggedField };
  /**
   * What somebody needs to read the name and the values, and all of it if there are several: the same
   * that shows it to them elsewhere. "any staff" is for everybody who reads the log.
   */
  readonly needs: Needs;
  /** What else they have to be allowed to read, because the thing names it. */
  readonly names?: readonly Named[];
  /** The account that it is about. The log forgets the name and the values together with it. */
  readonly accountId?: string | null;
  /**
   * The address of somebody who may have no account. The log forgets the name and the values with an
   * account or a record that has it.
   */
  readonly address?: string;
  /** What somebody was at when they did it. The log forgets the name and the values with this too. */
  readonly from?: { readonly collection: string; readonly id: string };
  /** It is about a person, so the log forgets the name once the thing is gone for good. */
  readonly isPersonal?: boolean;
  /** What else the sentence says, as {note}, such as the button that somebody pressed. */
  readonly note?: string;
  /** The whole name of another sentence, for an operation that does more than one kind of thing. */
  readonly did?: string;
}

/**
 * Finds what an operation is about, from its input. `null` if it isn't there, which is so before
 * something is made and after it is gone for good. One that does something to several gives all of
 * them, always in the same order, and each gets a line. `done` is the answer of the operation, for
 * something that has its ID only then.
 */
export type ReadThing<Services, Found = Thing | null | readonly (Thing | null)[]> = (
  input: { readonly [key: string]: Json },
  done?: Json,
) => Effect.Effect<Found, Failure, Services | Call>;

/** What the activity log keeps of an operation that staff ask for. */
export interface Logging {
  /**
   * "change" is for what changes something, and "never" for what only reads. A "download" only reads
   * too, and takes data out of Studio. Studio sends a "draft" while somebody types, so what one person
   * does to one thing in a quarter of an hour is one line.
   */
  readonly log: "change" | "never" | "download" | "draft";
  /** Who knows what it is about: a name in `things` of its module. */
  readonly thing?: string;
}
