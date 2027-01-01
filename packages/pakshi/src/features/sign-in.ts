import type { Join } from "@repo/definition";
import { authorError } from "@repo/module/site";

import { currentContext, emailProof, isPressed, originOf } from "../calling/context.ts";
import type { NewCookie } from "../calling/cookies.ts";
import { leadOn, rememberInAddress } from "../calling/redirect.ts";
import { leadTo } from "../page/go.ts";
import type { Go } from "../page/types.ts";
import type { Scope } from "../scope.ts";

/** What a sign-in page shows to one browser. */
export interface OpenedSignIn {
  /**
   * Where a code went, or `null` if the page still asks for an address. It is whole once, right after
   * the code went out. Whoever opens the page later reads "a…@home.example".
   */
  readonly sentTo: string | null;
  /**
   * Why not everybody gets a code at the moment, in their language. It is there while strangers ask for
   * many codes, and it says who gets one and when to ask again. Show it in place of "We sent an email".
   */
  readonly notForAll: string | null;
  /** Where they go afterwards. Give it to `check` and `google`. */
  readonly returnTo: string;
  /** Why they are here again, in their language. It is there once. */
  readonly problem: string | null;
  /**
   * What happens afterwards with a form that somebody sent before they were signed in. It can have been
   * somebody else at this computer, so show it with a link to `deleteAt`, such as "This wasn't me".
   */
  readonly waits: { readonly says: string; readonly deleteAt: string } | null;
  /** What `signInWith` in your definition allows. */
  readonly ways: readonly ("email" | "google")[];
  /**
   * Whose first sign-in also makes the account: that of anyone, of whoever has an address at one of
   * these domains, or of nobody.
   */
  readonly join: Join;
}

interface ReturnTo {
  /** A page of your site. An address of another site is ignored. */
  readonly returnTo?: string | null | undefined;
}

/** Signs a visitor in on a page of your own. */
export interface SignIn {
  /**
   * What the page shows, for a query. Verified visitors resume any unfinished details. Signed-in
   * visitors go straight to `?returnTo=`, the page they came from, or `pages.afterSignIn`.
   */
  open(options?: ReturnTo): Promise<OpenedSignIn>;
  /**
   * Emails a code, for an action. The answer is the same for an address that has no account. Pakshi
   * limits how many codes one address and one network get, and refuses more with `too_many`.
   */
  send(email: string): Promise<void>;
  /** Emails a code once more to the address that got the last one from this browser. */
  sendAgain(): Promise<void>;
  /**
   * Signs the visitor in with the code that they typed, for an action. Return what it gives, and they go
   * to `returnTo`, or first to Pakshi's page for the account fields that are required. A wrong code is
   * refused with `invalid`.
   */
  check(typed: { readonly code: string } & ReturnTo): Promise<Go>;
  /** Leads to Google, for an action. Return what it gives. */
  google(options?: ReturnTo): Promise<Go>;
  /** Asks for an address again, in place of the code. */
  startOver(): Promise<void>;
}

const takeAway = (kept: NewCookie["kept"]): NewCookie => ({ kept, value: null, seconds: 0 });

/** A path of the site is another page than the one where people sign in. */
const isElsewhere = (path: string, signInPath: string) => path.split("?")[0] !== signInPath;

/** Otherwise a link of somebody else could sign a visitor in to an account of theirs. */
function inAction(name: string) {
  if (!isPressed())
    throw authorError(
      `site.accounts.${name} works only when a visitor presses something, because any link can lead to a page. Call it in an action().`,
    );
  return currentContext();
}

export function signInClient({ ask, definition }: Pick<Scope, "ask" | "definition">): SignIn {
  const leave = (cookies: readonly string[]) => void currentContext().newCookies.push(...cookies);
  const browserOf = (context: ReturnType<typeof currentContext>) => ({
    origin: originOf(context),
    reads: context.reads,
  });
  const goWith = ({
    to,
    cookies,
  }: {
    readonly to: string;
    readonly cookies: readonly string[];
  }) => {
    leave(cookies);
    return leadTo({ url: to });
  };
  return {
    async open({ returnTo: given } = {}) {
      const context = currentContext();
      const { cameFrom, page } = context;
      const own = definition.pages.signIn;
      const returnTo = given ?? new URL(page, originOf(context)).searchParams.get("returnTo");
      if (!returnTo && cameFrom !== null && own !== undefined && isElsewhere(cameFrom, own))
        throw rememberInAddress(own, cameFrom);
      const { isSignedIn, details, cookies, ...opened } = await ask("accounts.open_sign_in", {
        browser: browserOf(context),
        signingIn: context.signingIn,
        waiting: context.waiting,
        returnTo: returnTo ?? cameFrom,
      });
      if (isSignedIn) throw leadOn(context, opened.returnTo);
      if (details) throw leadOn(context, details);
      leave(cookies);
      return opened;
    },
    async send(email) {
      const context = inAction("signIn.send");
      const { signingIn } = context;
      const browser = browserOf(context);
      leave(
        (
          await ask("accounts.send_code", {
            browser,
            signingIn,
            ...(definition.turnstile && { token: emailProof() ?? "" }),
            email,
          })
        ).cookies,
      );
    },
    async sendAgain() {
      const context = inAction("signIn.sendAgain");
      const { signingIn } = context;
      const browser = browserOf(context);
      leave(
        (
          await ask("accounts.send_code", {
            browser,
            signingIn,
            ...(definition.turnstile && { token: emailProof() ?? "" }),
            email: null,
          })
        ).cookies,
      );
    },
    async check({ code, returnTo = null }) {
      const context = inAction("signIn.check");
      const { signingIn } = context;
      const browser = browserOf(context);
      return goWith(await ask("accounts.check_code", { browser, signingIn, code, returnTo }));
    },
    async google({ returnTo = null } = {}) {
      const browser = browserOf(inAction("signIn.google"));
      return goWith(await ask("accounts.go_to_google", { browser, returnTo }));
    },
    async startOver() {
      inAction("signIn.startOver").newCookies.push(takeAway("signing-in"));
    },
  };
}

/** A phone or a computer on which somebody can sign in without a code. */
export interface Passkey {
  readonly id: string;
  /** The address of the site where it was made, such as "www.saanjh.example". It works only there. */
  readonly host: string;
  /** Such as "Chrome", or `null` if the browser didn't say so. */
  readonly browser: string | null;
  /** Such as "Android". */
  readonly system: string | null;
  readonly createdAt: Date;
}
export interface Passkeys {
  /** The passkeys of the visitor, the oldest first, also those that work only at another address. */
  list(): Promise<readonly Passkey[]>;
  /** Deletes one, for example of a lost phone. The visitor still signs in with a code. */
  remove(id: string): Promise<void>;
}

export const passkeysClient = ({ ask }: Pick<Scope, "ask">): Passkeys => ({
  async list() {
    const all = await ask("accounts.list_passkeys", {});
    return all.map(({ createdAt, ...one }) => ({ ...one, createdAt: new Date(createdAt) }));
  },
  async remove(id) {
    await ask("accounts.remove_passkey", { id });
  },
});

/** Ends the session, and takes its cookie out of the browser. */
export const signOutWith =
  ({ ask }: Pick<Scope, "ask">) =>
  async ({ everywhere = false }: { readonly everywhere?: boolean } = {}) => {
    const { newCookies } = inAction("signOut");
    await ask("accounts.sign_out", { everywhere });
    newCookies.push(takeAway("session"), takeAway("signing-in"));
  };
