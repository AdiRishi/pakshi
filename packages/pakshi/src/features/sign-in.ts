import { currentContext } from "../calling/context.ts";
import type { NewCookie } from "../calling/cookies.ts";
import { signedInRedirect } from "../calling/redirect.ts";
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
  /** With "anyone", the first sign-in also makes the account. */
  readonly join: "anyone" | "invited";
}

interface ReturnTo {
  /** A page of your site. An address of another site is ignored. */
  readonly returnTo?: string | null | undefined;
}

/** Signs a visitor in on a page of your own. */
export interface SignIn {
  /**
   * What the page shows, for a query. Somebody who is signed in already goes on to `returnTo` at once.
   * Without `returnTo`, that is the page that they come from, or `pages.afterSignIn`.
   */
  open(options?: ReturnTo): Promise<OpenedSignIn>;
  /**
   * Emails a code, for an action. The answer is the same for an address that has no account. Pakshi
   * limits how many codes one address and one network get, and refuses more with `too_many`.
   */
  send(email: string): Promise<void>;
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

export function signInClient({ ask }: Pick<Scope, "ask">): SignIn {
  const leave = (cookies: readonly string[]) => void currentContext().newCookies.push(...cookies);
  const browserOf = ({ origin, reads }: ReturnType<typeof currentContext>) => ({ origin, reads });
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
    async open({ returnTo } = {}) {
      const context = currentContext();
      const { isSignedIn, cookies, ...opened } = await ask("accounts.open_sign_in", {
        browser: browserOf(context),
        signingIn: context.signingIn,
        waiting: context.waiting,
        returnTo: returnTo ?? context.cameFrom,
      });
      if (isSignedIn) throw signedInRedirect(context, opened.returnTo);
      leave(cookies);
      return opened;
    },
    async send(email) {
      const browser = browserOf(currentContext());
      leave((await ask("accounts.send_code", { browser, email })).cookies);
    },
    async check({ code, returnTo = null }) {
      const context = currentContext();
      const { signingIn } = context;
      const browser = browserOf(context);
      return goWith(await ask("accounts.check_code", { browser, signingIn, code, returnTo }));
    },
    async google({ returnTo = null } = {}) {
      const browser = browserOf(currentContext());
      return goWith(await ask("accounts.go_to_google", { browser, returnTo }));
    },
    async startOver() {
      currentContext().newCookies.push(takeAway("signing-in"));
    },
  };
}

/** Ends the session, and takes its cookie out of the browser. */
export const signOutWith =
  ({ ask }: Pick<Scope, "ask">) =>
  async ({ everywhere = false }: { readonly everywhere?: boolean } = {}) => {
    await ask("accounts.sign_out", { everywhere });
    currentContext().newCookies.push(takeAway("session"), takeAway("signing-in"));
  };
