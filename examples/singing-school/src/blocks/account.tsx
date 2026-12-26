// Copied from pakshi 0.0.0. Keep this line, because an update reads it.
import { ActionForm, Time, useNewPasskey } from "pakshi/react";
import type { ReactNode } from "react";

import { type openAccount, removePasskey, saveDetails, signOut } from "./account-actions";
import { control, label, link, mistake, notice, plain, quiet, strong } from "./parts";

/** Write these in the language of your site. */
const words = {
  details: "About you",
  name: "Name",
  phone: "Phone number",
  letters: "Send me Asha’s letters",
  save: "Save",
  saved: "Your details are saved.",
  signedInAs: (email: string) => `You sign in with ${email}, and our emails go there.`,
  newAddress: "Change address",
  payments: "Payments and subscriptions",
  passkeys: "Signing in without a code",
  passkeyWhy:
    "With a passkey, you sign in with your fingerprint, your face or the PIN of your phone.",
  passkeyAdd: "Add a passkey",
  passkeyAdded: "This phone or computer has a passkey now.",
  /** Such as "Chrome on Android". A browser can keep quiet about both. */
  passkeyOn: (browser: string | null, system: string | null) =>
    [browser ?? "A browser", system].filter(Boolean).join(" on "),
  passkeyElsewhere: (host: string) => `It works only at ${host}.`,
  passkeyLost: "Have you lost a phone? Delete its passkey, and sign out everywhere.",
  passkeyRemove: "Delete",
  signingOut: "Signing out",
  signOut: "Sign out",
  everywhereWhy:
    "If you signed in on a phone or computer that you don't have any more, sign out everywhere.",
  everywhere: "Sign out everywhere",
  delete: "Delete your account",
};

interface AccountProps {
  /** What `openAccount` gives, from the loader of your page. */
  readonly account: Awaited<ReturnType<typeof openAccount>>;
}

export function Account({ account }: AccountProps) {
  return (
    <div data-block="account" className="grid max-w-md content-start gap-10">
      <Details account={account} />
      <Passkeys passkeys={account.passkeys} />
      <Part title={words.signingOut}>
        <SignOut everywhere={false}>{words.signOut}</SignOut>
        <p className="m-0">{words.everywhereWhy}</p>
        <SignOut everywhere>{words.everywhere}</SignOut>
      </Part>
      {/* These are pages of Pakshi, which the router doesn't know. */}
      <ul className="m-0 grid list-none gap-3 p-0">
        <li>
          <a href="/pakshi/account" className={link}>
            {words.payments}
          </a>
        </li>
        <li>
          <a href="/pakshi/account/delete" className={link}>
            {words.delete}
          </a>
        </li>
      </ul>
    </div>
  );
}

function Details({ account }: AccountProps) {
  return (
    <Part title={words.details}>
      <p className="m-0 wrap-anywhere">
        {words.signedInAs(account.email)}{" "}
        <a href="/pakshi/account/email" className={link}>
          {words.newAddress}
        </a>
      </p>
      <ActionForm action={saveDetails} noValidate className="grid gap-4">
        {(form) => (
          <>
            <div>
              <label htmlFor={form.field("name").id} className={label}>
                {words.name}
              </label>
              <input
                defaultValue={account.name ?? ""}
                {...form.field("name")}
                autoComplete="name"
                className={control}
              />
              {form.errors.name && <p className={mistake}>{form.errors.name}</p>}
            </div>
            <div>
              <label htmlFor={form.field("phone").id} className={label}>
                {words.phone}
              </label>
              <input
                defaultValue={account.phone ?? ""}
                {...form.field("phone")}
                autoComplete="tel"
                className={control}
              />
              {form.errors.phone && <p className={mistake}>{form.errors.phone}</p>}
            </div>
            <label className="flex items-center gap-3">
              <input
                {...form.field("wantsLetters")}
                defaultChecked={account.wantsLetters}
                className="accent-floor size-5"
              />
              {words.letters}
            </label>
            {form.refused && (
              <p className={mistake} role="alert">
                {form.refused.message}
              </p>
            )}
            <button disabled={form.pending} className={strong}>
              {words.save}
            </button>
            <output>{form.done && !form.pending && words.saved}</output>
          </>
        )}
      </ActionForm>
    </Part>
  );
}

function Passkeys({ passkeys }: Pick<AccountProps["account"], "passkeys">) {
  const { isPossible, pending, problem, isDone, add } = useNewPasskey();
  if (!isPossible && !passkeys.length) return null;
  return (
    <Part title={words.passkeys}>
      <p className="m-0">{words.passkeyWhy}</p>
      {passkeys.length > 0 && (
        <ul className="m-0 grid w-full list-none p-0">
          {passkeys.map(({ id, browser, system, createdAt, elsewhere }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-x-6">
              <span>
                {words.passkeyOn(browser, system)}, <Time value={createdAt} />.{" "}
                {elsewhere !== null && words.passkeyElsewhere(elsewhere)}
              </span>
              <ActionForm action={removePasskey} values={{ id }}>
                {(form) => (
                  <button disabled={form.pending} className={plain}>
                    {words.passkeyRemove}
                  </button>
                )}
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      {passkeys.length > 0 && <p className="m-0">{words.passkeyLost}</p>}
      {isDone && <output className={notice}>{words.passkeyAdded}</output>}
      {problem !== null && (
        <p className={mistake} role="alert">
          {problem}
        </p>
      )}
      {isPossible && (
        <button type="button" disabled={pending} onClick={() => void add()} className={quiet}>
          {words.passkeyAdd}
        </button>
      )}
    </Part>
  );
}

const Part = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <section className="grid justify-items-start gap-4 [&>form]:w-full">
    <h2 className="m-0 text-xl font-bold">{title}</h2>
    {children}
  </section>
);

const SignOut = ({
  everywhere,
  children,
}: {
  readonly everywhere: boolean;
  readonly children: ReactNode;
}) => (
  <ActionForm action={signOut} values={{ everywhere }}>
    {(form) => (
      <button disabled={form.pending} className={quiet}>
        {children}
      </button>
    )}
  </ActionForm>
);
