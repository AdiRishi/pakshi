import { useFormat } from "@repo/ui";
// Copied from pakshi 0.0.0. Keep this line, because an update reads it.
import { ActionForm, useNewPasskey } from "pakshi/react";
import type { ReactNode } from "react";

import { inLanguages, useWords } from "../words";
import { type openAccount, removePasskey, saveDetails, signOut } from "./account-actions";
import { control, label, link, mistake, notice, plain, quiet, strong } from "./parts";

const words = inLanguages({
  en: {
    details: "Your details",
    name: "Name",
    phone: "Phone number",
    save: "Save",
    saved: "Your details are saved.",
    signedInAs: (email: string) => `You sign in with ${email}, and our emails go there.`,
    newAddress: "Change address",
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
    administrator:
      "You are an administrator. Before you can delete your account, another one has to end that.",
  },
  fr: {
    details: "Vos informations",
    name: "Nom",
    phone: "Numéro de téléphone",
    save: "Enregistrer",
    saved: "Vos informations sont enregistrées.",
    signedInAs: (email) => `Vous vous connectez avec ${email}, et nos e-mails y arrivent.`,
    newAddress: "Changer d'adresse",
    passkeys: "Se connecter sans code",
    passkeyWhy:
      "Avec une clé d'accès, vous vous connectez avec votre empreinte, votre visage ou le code de votre téléphone.",
    passkeyAdd: "Ajouter une clé d'accès",
    passkeyAdded: "Ce téléphone ou cet ordinateur a maintenant une clé d'accès.",
    passkeyOn: (browser, system) =>
      [browser ?? "Un navigateur", system].filter(Boolean).join(" sur "),
    passkeyElsewhere: (host) => `Elle ne fonctionne que sur ${host}.`,
    passkeyLost:
      "Vous avez perdu un téléphone ? Supprimez sa clé d'accès, et déconnectez-vous partout.",
    passkeyRemove: "Supprimer",
    signingOut: "Déconnexion",
    signOut: "Se déconnecter",
    everywhereWhy:
      "Si vous vous êtes connecté sur un téléphone ou un ordinateur que vous n'avez plus, déconnectez-vous partout.",
    everywhere: "Se déconnecter partout",
    delete: "Supprimer votre compte",
    administrator:
      "Vous êtes administrateur. Avant que vous puissiez supprimer votre compte, un autre administrateur doit y mettre fin.",
  },
});

interface AccountProps {
  /** What `openAccount` gives, from the loader of your page. */
  readonly account: Awaited<ReturnType<typeof openAccount>>;
}
interface OwnProps extends AccountProps {
  /** Another one has to end that before they can delete their account. */
  readonly isAdministrator: boolean;
}

export function Account({ account, isAdministrator }: OwnProps) {
  const text = useWords(words);
  return (
    <div data-block="account" className="grid max-w-md content-start gap-10">
      <Details account={account} />
      <Passkeys passkeys={account.passkeys} />
      <Part title={text.signingOut}>
        <SignOut everywhere={false}>{text.signOut}</SignOut>
        <p className="m-0">{text.everywhereWhy}</p>
        <SignOut everywhere>{text.everywhere}</SignOut>
      </Part>
      {isAdministrator ? (
        <p className="m-0">{text.administrator}</p>
      ) : (
        <p className="m-0">
          {/* This is a page of Pakshi, which the router doesn't know. */}
          <a href="/pakshi/account/delete" className={link}>
            {text.delete}
          </a>
        </p>
      )}
    </div>
  );
}

function Details({ account }: AccountProps) {
  const text = useWords(words);
  return (
    <Part title={text.details}>
      <p className="m-0 wrap-anywhere">
        {text.signedInAs(account.email)}{" "}
        <a href="/pakshi/account/email" className={link}>
          {text.newAddress}
        </a>
      </p>
      <ActionForm action={saveDetails} noValidate className="grid gap-4">
        {(form) => (
          <>
            <div>
              <label htmlFor={form.field("name").id} className={label}>
                {text.name}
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
                {text.phone}
              </label>
              <input
                defaultValue={account.phone ?? ""}
                {...form.field("phone")}
                autoComplete="tel"
                className={control}
              />
              {form.errors.phone && <p className={mistake}>{form.errors.phone}</p>}
            </div>
            {form.refused && (
              <p className={mistake} role="alert">
                {form.refused.message}
              </p>
            )}
            <button disabled={form.pending} className={`${strong} justify-self-start`}>
              {text.save}
            </button>
            <output>{form.done && !form.pending && text.saved}</output>
          </>
        )}
      </ActionForm>
    </Part>
  );
}

function Passkeys({ passkeys }: Pick<AccountProps["account"], "passkeys">) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { isPossible, pending, problem, isDone, add } = useNewPasskey();
  if (!isPossible && !passkeys.length) return null;
  return (
    <Part title={text.passkeys}>
      <p className="m-0">{text.passkeyWhy}</p>
      {passkeys.length > 0 && (
        <ul className="m-0 grid w-full list-none p-0">
          {passkeys.map(({ id, browser, system, addedAt, elsewhere }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-x-6">
              <span>
                {text.passkeyOn(browser, system)}, {momentInside(addedAt.getTime())}.{" "}
                {elsewhere !== null && text.passkeyElsewhere(elsewhere)}
              </span>
              <ActionForm action={removePasskey} values={{ id }}>
                {(form) => (
                  <button disabled={form.pending} className={plain}>
                    {text.passkeyRemove}
                  </button>
                )}
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      {passkeys.length > 0 && <p className="m-0">{text.passkeyLost}</p>}
      {isDone && <output className={notice}>{text.passkeyAdded}</output>}
      {problem !== null && (
        <p className={mistake} role="alert">
          {problem}
        </p>
      )}
      {isPossible && (
        <button type="button" disabled={pending} onClick={() => void add()} className={quiet}>
          {text.passkeyAdd}
        </button>
      )}
    </Part>
  );
}

const Part = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <section className="grid justify-items-start gap-4 [&>form]:w-full">
    <h2 className="m-0 text-base font-semibold">{title}</h2>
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
