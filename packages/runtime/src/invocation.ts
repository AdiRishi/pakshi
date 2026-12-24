import type { Json } from "@repo/protocol";
import type { SQL } from "drizzle-orm";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface SiteUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

export interface StaffMember {
  readonly id: string;
  readonly email: string | null;
  readonly owner: boolean;
  /** Full names, such as `forms.edit`. An owner may do everything, whatever this holds. */
  readonly permissions: readonly string[];
}

/** Who made this call. A job has no caller, so every field is empty. */
export class Caller extends Context.Service<
  Caller,
  {
    /** A browser that has not signed in, once its credential is verified. */
    readonly guest: Effect.Effect<string | null>;
    /** Resolved by the Auth module when first read. */
    readonly user: Effect.Effect<SiteUser | null>;
    readonly staff: StaffMember | null;
    /**
     * The IP address of a webhook's sender, or of a visitor if the site passes it on. For IPv6 it
     * is their /64 network, such as `2001:db8:0:7::/64`, because they can choose the rest. Use it
     * only to limit abuse.
     */
    readonly address: string | null;
  }
>()("runtime/Caller") {}

/** What belongs to one request or queue message. Never keep it after the handler returns. */
export class Invocation extends Context.Service<
  Invocation,
  {
    /**
     * Runs after the handler has finished, without delaying its reply. Work added by follow-up
     * work runs after it. Throws once everything has finished.
     */
    readonly after: (work: Effect.Effect<void>) => void;
    /** Calls the Site Worker of the release this request belongs to. */
    readonly callSite: ((handler: string, input: Json) => Promise<Json>) | null;
    /** Asks the host whether a staff member holds a permission, such as "forms.publish". */
    readonly allows: ((member: string, permission: string) => Promise<boolean>) | null;
  }
>()("runtime/Invocation") {}

/** Services a handler may use while it runs, but may not keep. */
export type InvocationServices = Caller | Invocation;

/** Provided by the Auth module, and used by the Runtime to resolve `Caller.user`. */
export class Users extends Context.Service<
  Users,
  {
    readonly current: (cookie: string) => Effect.Effect<SiteUser | null>;
    /** False only once the account has been deleted. Its ID is never used again. */
    readonly exists: (userId: string) => Effect.Effect<boolean>;
    /**
     * Accounts with these IDs, or the first 50 whose address contains the text. Ordered by address.
     */
    readonly find: (
      which: { readonly ids: readonly string[] } | { readonly search: string },
    ) => Effect.Effect<readonly Pick<SiteUser, "id" | "email">[]>;
    /**
     * Selects the IDs of all accounts whose address contains the text. Another module puts it into
     * its own query, so that thousands of IDs never leave the database.
     */
    readonly addressed: (text: string) => SQL;
  }
>()("auth/Users") {}
