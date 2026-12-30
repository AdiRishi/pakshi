import type { Permission } from "@repo/definition";
import type { Said } from "@repo/definition/texts";
import type * as Effect from "effect/Effect";

import type { Place } from "../attention/place.ts";
import type { Call } from "../calls/call.ts";
import type { Failure } from "../calls/failure.ts";

/** One thing that somebody was looking for. */
export interface Found {
  /** What it is called. It can be empty. */
  readonly title: string;
  /** What tells it from others of the same name, such as an email address. */
  readonly hint?: string | null;
  /** The day that does the same, in milliseconds since 1970. */
  readonly at?: number;
  readonly opens: Place;
}

/** One part of the site that somebody can look through, such as its people or one collection. */
export interface Finder<Services> {
  readonly needs: Permission;
  /** Only for results selected under the member's assignments in this directory. */
  readonly directory?: string;
  /** What the part is called: a text of Pakshi, or a name that the site gave. */
  readonly label: Said;
  /** At most this many, the best or the newest first. */
  readonly find: (
    words: string,
    most: number,
  ) => Effect.Effect<readonly Found[], Failure, Services | Call>;
}

/** What a module can find on this site. */
export type Finds<Services> = Effect.Effect<readonly Finder<Services>[], Failure, Services | Call>;
