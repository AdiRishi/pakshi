import type { OpenedSignIn } from "pakshi";
import { ActionForm, usePasskey } from "pakshi/react";
import { useId, useState } from "react";

import { control, label, link, mistake, notice, plain, quiet, strong } from "./parts";
import { checkCode, goToGoogle, sendAgain, sendCode, startOver } from "./sign-in-actions";

/** Write these in the language of your site. */
const words = {
  /** With `join: "anyone"`, whoever is new gets an account. */
  anyone: "We'll email you a code. If you're new here, it also makes your account.",
  others: "We'll email you a code.",
  email: "Email address",
  send: "Email me a code",
  or: "or",
  google: "Continue with Google",
  passkey: "Use a passkey",
  sentTo: (email: string) => `We sent an email to ${email}. The code in it works for 10 minutes.`,
  code: "Code",
  codeHelp:
    "The 8 digits from the newest email. Never give them to anybody. If you can't find it, look in your spam folder.",
  check: "Sign in",
  again: "Send a new code",
  sentAgain: "We sent another email.",
  other: "Use another address",
  notMine: "This wasn't me. Delete it.",
};

/** `signIn` is what `openSignIn` gives, from the loader of your page. */
export function SignIn({ signIn }: { readonly signIn: OpenedSignIn }) {
  const { waits, problem, sentTo } = signIn;
  return (
    <div data-block="sign-in" className="grid max-w-md content-start gap-6">
      {waits && (
        <output className={notice}>
          <span>{waits.says}</span>
          <a href={waits.deleteAt} className={link}>
            {words.notMine}
          </a>
        </output>
      )}
      {problem !== null && (
        <p className={notice} role="alert">
          {problem}
        </p>
      )}
      {sentTo === null ? <AskWho signIn={signIn} /> : <AskCode signIn={signIn} sentTo={sentTo} />}
    </div>
  );
}

function AskWho({ signIn: { ways, join, returnTo } }: { readonly signIn: OpenedSignIn }) {
  const hasEmail = ways.includes("email");
  const hasGoogle = ways.includes("google");
  const passkey = usePasskey({ returnTo });
  return (
    <>
      {hasEmail && (
        <ActionForm action={sendCode} noValidate className="grid gap-4">
          {(form) => (
            <>
              <p className="m-0">{join === "anyone" ? words.anyone : words.others}</p>
              <div>
                <label htmlFor={form.field("email").id} className={label}>
                  {words.email}
                </label>
                <input
                  {...form.field("email")}
                  autoFocus
                  autoComplete="email webauthn"
                  autoCapitalize="none"
                  spellCheck={false}
                  className={control}
                />
                {form.errors.email && <p className={mistake}>{form.errors.email}</p>}
              </div>
              {form.refused && <Refused message={form.refused.message} />}
              <button disabled={form.pending} className={strong}>
                {words.send}
              </button>
            </>
          )}
        </ActionForm>
      )}
      {hasEmail && (hasGoogle || passkey.isPossible) && (
        <p className="m-0 text-center">{words.or}</p>
      )}
      {hasGoogle && (
        <ActionForm action={goToGoogle} values={{ returnTo }} className="grid gap-4">
          {(form) => (
            <>
              {form.refused && <Refused message={form.refused.message} />}
              <button disabled={form.pending} className={hasEmail ? quiet : strong}>
                <GoogleSign />
                {words.google}
              </button>
            </>
          )}
        </ActionForm>
      )}
      {passkey.isPossible && (
        <div className="grid gap-4">
          {passkey.problem !== null && <Refused message={passkey.problem} />}
          <button
            type="button"
            disabled={passkey.pending}
            onClick={() => void passkey.signIn()}
            className={quiet}
          >
            {words.passkey}
          </button>
        </div>
      )}
    </>
  );
}

function AskCode({
  signIn: { ways, returnTo, notForAll },
  sentTo: sentToNow,
}: {
  readonly signIn: OpenedSignIn;
  readonly sentTo: string;
}) {
  const id = useId();
  // Later it is shortened, because somebody else can open the page. Whoever typed it still sees all of it.
  const [sentTo] = useState(sentToNow);
  return (
    <>
      <ActionForm action={checkCode} values={{ returnTo }} noValidate className="grid gap-4">
        {(form) => (
          <>
            <p id={id} className="m-0 wrap-anywhere">
              {notForAll === null ? words.sentTo(sentTo) : `${notForAll} (${sentTo})`}
            </p>
            <div>
              <label htmlFor={form.field("code").id} className={label}>
                {words.code}
              </label>
              <input
                {...form.field("code")}
                autoFocus
                autoComplete="one-time-code"
                inputMode="numeric"
                // The two groups would change places on a page from right to left.
                dir="ltr"
                maxLength={20}
                aria-describedby={`${id} ${id}-help`}
                className={`${control} max-w-48 tracking-widest tabular-nums`}
              />
              {form.errors.code && <p className={mistake}>{form.errors.code}</p>}
              <p id={`${id}-help`} className="mt-1 mb-0">
                {words.codeHelp}
              </p>
            </div>
            {form.refused && <Refused message={form.refused.message} />}
            <button disabled={form.pending} className={strong}>
              {words.check}
            </button>
          </>
        )}
      </ActionForm>
      <div className="flex flex-wrap gap-x-6">
        {ways.includes("email") && (
          <ActionForm action={sendAgain}>
            {(form) => (
              <>
                <button disabled={form.pending} className={plain}>
                  {words.again}
                </button>
                <output className="block">{form.done && !form.pending && words.sentAgain}</output>
                {form.refused && <Refused message={form.refused.message} />}
              </>
            )}
          </ActionForm>
        )}
        <ActionForm action={startOver}>
          {(form) => (
            <button disabled={form.pending} className={plain}>
              {words.other}
            </button>
          )}
        </ActionForm>
      </div>
    </>
  );
}

const Refused = ({ message }: { readonly message: string }) => (
  <p className={mistake} role="alert">
    {message}
  </p>
);

const GoogleSign = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="shrink-0">
    <path
      fill="#4285F4"
      d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"
    />
    <path
      fill="#34A853"
      d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"
    />
    <path
      fill="#FBBC05"
      d="M3.97 10.72a5.41 5.41 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z"
    />
    <path
      fill="#EA4335"
      d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.59A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"
    />
  </svg>
);
