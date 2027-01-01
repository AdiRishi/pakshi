// Copied from pakshi 0.0.0. Keep this line, because an update reads it.
import type { OpenedSignIn } from "pakshi";
import { ActionForm, usePasskey } from "pakshi/react";
import { useId, useState } from "react";

import { inLanguages } from "../words";
import { control, label, link, mistake, notice, plain, quiet, strong } from "./parts";
import { checkCode, goToGoogle, sendAgain, sendCode, startOver } from "./sign-in-actions";

const words = inLanguages({
  en: {
    who: "We'll email you a code.",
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
  },
  fr: {
    who: "Nous vous enverrons un code par e-mail.",
    email: "Adresse e-mail",
    send: "M'envoyer un code",
    or: "ou",
    google: "Continuer avec Google",
    passkey: "Utiliser une clé d'accès",
    sentTo: (email) =>
      `Nous avons envoyé un e-mail à ${email}. Son code fonctionne pendant 10 minutes.`,
    code: "Code",
    codeHelp:
      "Les 8 chiffres de l'e-mail le plus récent. Ne les donnez jamais à personne. Si vous ne le trouvez pas, regardez dans les courriers indésirables.",
    check: "Se connecter",
    again: "Envoyer un autre code",
    sentAgain: "Nous avons envoyé un autre e-mail.",
    other: "Utiliser une autre adresse",
    notMine: "Ce n'était pas moi. Le supprimer.",
  },
});
type Language = keyof typeof words;

/** `signIn` is what `openSignIn` gives, from the loader of your page. */
interface SignInProps {
  readonly signIn: OpenedSignIn;
  readonly language: Language;
}

export function SignIn({ signIn, language }: SignInProps) {
  const text = words[language];
  const { waits, problem, sentTo } = signIn;
  return (
    <div data-block="sign-in" className="grid max-w-md content-start gap-6">
      {waits && (
        <output className={notice}>
          <span>{waits.says}</span>
          <a href={waits.deleteAt} className={link}>
            {text.notMine}
          </a>
        </output>
      )}
      {problem !== null && (
        <p className={notice} role="alert">
          {problem}
        </p>
      )}
      {sentTo === null ? (
        <AskWho signIn={signIn} language={language} />
      ) : (
        <AskCode signIn={signIn} language={language} sentTo={sentTo} />
      )}
    </div>
  );
}

function AskWho({ signIn: { ways, returnTo }, language }: SignInProps) {
  const text = words[language];
  const hasEmail = ways.includes("email");
  const hasGoogle = ways.includes("google");
  const passkey = usePasskey({ returnTo });
  return (
    <>
      {hasEmail && (
        <ActionForm action={sendCode} noValidate className="grid gap-4">
          {(form) => (
            <>
              <p className="m-0">{text.who}</p>
              <div>
                <label htmlFor={form.field("email").id} className={label}>
                  {text.email}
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
                {text.send}
              </button>
            </>
          )}
        </ActionForm>
      )}
      {hasEmail && (hasGoogle || passkey.isPossible) && (
        <p className="m-0 text-center">{text.or}</p>
      )}
      {hasGoogle && (
        <ActionForm action={goToGoogle} values={{ returnTo }} className="grid gap-4">
          {(form) => (
            <>
              {form.refused && <Refused message={form.refused.message} />}
              <button disabled={form.pending} className={hasEmail ? quiet : strong}>
                <GoogleSign />
                {text.google}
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
            {text.passkey}
          </button>
        </div>
      )}
    </>
  );
}

function AskCode({
  signIn: { ways, returnTo },
  language,
  sentTo: sentToNow,
}: SignInProps & { readonly sentTo: string }) {
  const text = words[language];
  const id = useId();
  // Later it is shortened, because somebody else can open the page. Whoever typed it still sees all of it.
  const [sentTo] = useState(sentToNow);
  return (
    <>
      <ActionForm action={checkCode} values={{ returnTo }} noValidate className="grid gap-4">
        {(form) => (
          <>
            <p id={id} className="m-0 wrap-anywhere">
              {text.sentTo(sentTo)}
            </p>
            <div>
              <label htmlFor={form.field("code").id} className={label}>
                {text.code}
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
                {text.codeHelp}
              </p>
            </div>
            {form.refused && <Refused message={form.refused.message} />}
            <button disabled={form.pending} className={strong}>
              {text.check}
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
                  {text.again}
                </button>
                <output className="block">{form.done && !form.pending && text.sentAgain}</output>
                {form.refused && <Refused message={form.refused.message} />}
              </>
            )}
          </ActionForm>
        )}
        <ActionForm action={startOver}>
          {(form) => (
            <button disabled={form.pending} className={plain}>
              {text.other}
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
