import type { PressedBy, SiteDefinition, StaffRights } from "@repo/definition";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { TextLanguage } from "../words.ts";

/** One version of a site's definition. Two can answer at once while a deployment switches. */
export interface Release {
  readonly number: number;
  readonly definition: SiteDefinition;
}

/** Whoever makes the request on the website. */
export interface Visitor {
  /** A random, revocable consent cookie. Only Visits can connect it to history. */
  readonly analytics?: string;
  /**
   * The ID of their session, under which only the accounts module finds who signed in. It is made
   * from the secret in the cookie before the work begins, because a transaction can't wait for that.
   */
  readonly session: string | null;
  /** Remembers a browser that hasn't signed in. */
  readonly guest: string | null;
  /** Shows a draft to a member of staff. Only the data module reads it, from `browser`. */
  readonly preview: string | null;
  readonly address: string | null;
}

export interface StaffAccess extends StaffRights {
  readonly id: string;
  /** One entry per role held in a directory. The target IDs stay in SQLite. */
  readonly assignments?: readonly {
    readonly directory: string;
    readonly role: string;
    readonly permissions: StaffRights["permissions"];
    readonly revision: string;
    readonly all: boolean;
  }[];
}

export interface Staff extends StaffAccess {
  readonly name: string;
  readonly email: string;
  /** The role in Studio, including the one an owner is looking at. Imports have none. */
  readonly role?: string;
  readonly isLooking?: true;
  /** The one that they use Studio in. */
  readonly language: TextLanguage;
}

/** Whoever is on the staff, as the one who asks. */
export const asStaff = (staff: Staff) => ({ actor: "staff", staff }) as const;

/** What belongs to one request, one job or one click in Studio. */
export class Call extends Context.Service<
  Call,
  {
    readonly release: Release;
    /** The extension that asks, by its id. `null` is the site itself. */
    readonly extension: string | null;
    /** What `{ $file: n }` in the input stands for. */
    readonly files: readonly File[];
    /** The one who asks for themselves. `null` for `site.system`, a job or an event. */
    readonly visitor: Visitor | null;
    /**
     * Where the answer is shown in the end, also if the business asks. Only what depends on that looks
     * at it: a preview, and the address of a private file. It says nothing about what they may have.
     */
    readonly browser: Visitor | null;
    /**
     * For whom this is done. A visitor gets their own things only, also when it is the site's code
     * that asks. The business is `site.system`, a job or an event.
     */
    readonly actor: "visitor" | "staff" | "business";
    /** `null` unless somebody clicked it in Studio. */
    readonly staff: Staff | null;
    /** What the member of staff may do whose button runs the site's code that asks. */
    readonly pressedBy: PressedBy | null;
    /** Resolved in this Runtime call. Never serialized with the press. */
    readonly initiator?: StaffAccess;
    /**
     * Names the event or the job that this is a part of. It stays the same when that runs again
     * after a failure, so that nothing happens twice. `null` for a visitor and in Studio.
     */
    readonly run: string | null;
    /** A build asks that visitors don't get. `onlyLooks` of the data module knows drafts as well. */
    readonly onlyReads: boolean;
    /**
     * Leaves the visitor's guest ID in their browser. Call it wherever something is stored or signed
     * under `visitor.guest`. Without it their next request comes from another guest, and nobody gets
     * a cookie for only looking at a page.
     */
    readonly rememberGuest: () => void;
    /** Runs after the answer has gone out, so it can't change the answer any more. */
    readonly after: (work: Effect.Effect<void>) => void;
  }
>()("@repo/module/Call") {}
