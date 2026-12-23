import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";

import { accountMessages } from "../account-messages";
import { type Security, type Visitor, getSecurity, refusal, signOut } from "../auth";
import type { Locale } from "../locale";
import { messages } from "../messages";
import { QuietButton } from "./account-fields";
import { PasswordForm } from "./password-form";
import { ReplaceBackupCodes, TurnOffTwoStep, TwoStepSetup } from "./two-step-forms";

interface SignedInProps {
  visitor: Visitor;
  locale: Locale;
  onSignedOut: () => void;
}

export function SignedIn({ visitor, locale, onSignedOut }: SignedInProps) {
  const t = messages[locale];
  const [status, setStatus] = useState<"idle" | "pending" | "failed">("idle");
  const pending = status === "pending";
  return (
    <div className="mt-8 flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
      <dl>
        <dt className="text-slate-700">{t.signedInAs}</dt>
        <dd className="mt-1 text-xl font-bold tracking-tight">{visitor.email}</dd>
      </dl>
      <div>
        {status === "failed" && (
          <p role="alert" className="mb-3 font-medium text-red-800">
            {t.signOutFailed}
          </p>
        )}
        <QuietButton
          aria-disabled={pending}
          onClick={() => {
            if (pending) return;
            setStatus("pending");
            signOut()
              .then(onSignedOut)
              .catch(() => setStatus("failed"));
          }}
        >
          {pending ? t.signingOut : t.signOut}
        </QuietButton>
      </div>
    </div>
  );
}

interface SettingProps {
  title: string;
  heading: Ref<HTMLHeadingElement>;
  enabled: boolean;
  status: string;
  description: ReactNode;
  /** Announced once a change is saved. */
  outcome: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}

function Setting({
  title,
  heading,
  enabled,
  status,
  description,
  outcome,
  actions,
  children,
}: SettingProps) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="border-ink/15 border-t py-8 first:border-t-0 first:pt-0"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3
          id={id}
          ref={heading}
          tabIndex={-1}
          className="text-2xl leading-snug font-bold tracking-[-0.03em] outline-none"
        >
          {title}
        </h3>
        <p
          className={`rounded-full px-3 py-0.5 text-sm font-bold ${enabled ? "bg-sun" : "bg-ink/8"}`}
        >
          {status}
        </p>
      </div>
      <div className="mt-2 max-w-[34rem] leading-relaxed">{description}</div>
      <output className="block font-bold not-empty:mt-4">{outcome}</output>
      {actions && <div className="mt-5 flex flex-wrap gap-3">{actions}</div>}
      {children && <div className="mt-8">{children}</div>}
    </section>
  );
}

type Change = "password" | "set-up" | "replace-codes" | "recover-codes" | "turn-off";
type Outcome = "passwordSaved" | "twoStepEnabled" | "codesReplaced" | "twoStepDisabled";

export function SecuritySettings({ visitor, locale, onSignedOut }: SignedInProps) {
  const t = accountMessages[locale];
  const [security, setSecurity] = useState<Security | null>(null);
  const [failed, setFailed] = useState(false);
  const [change, setChange] = useState<Change | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const password = useRef<HTMLHeadingElement>(null);
  const twoStep = useRef<HTMLHeadingElement>(null);

  const endSession = useEffectEvent(onSignedOut);

  // The page passes a new visitor each time it rechecks the session, so this also
  // picks up a change made in another tab.
  useEffect(() => {
    if (failed) return;
    let current = true;
    getSecurity()
      .then((found) => current && setSecurity(found))
      .catch((error: Error) => {
        if (!current) return;
        if (refusal(error) === "signed-out") endSession();
        else setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [visitor, failed]);

  function open(next: Change) {
    setOutcome(null);
    setChange(next);
    (next === "password" ? password : twoStep).current?.focus();
  }

  function close() {
    (change === "password" ? password : twoStep).current?.focus();
    setChange(null);
  }

  function finish(reached: Outcome, changed: Partial<Security> = {}) {
    setSecurity((known) => known && { ...known, ...changed });
    setOutcome(reached);
    close();
  }

  const shared = { locale, onSignedOut, onCancel: close };
  return (
    <section
      aria-labelledby="security"
      className="page grid gap-x-16 gap-y-10 py-14 sm:py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,38rem)]"
    >
      <div>
        <h2 id="security">{t.security}</h2>
        <p className="mt-4 max-w-[26rem] text-lg leading-relaxed">{t.securityIntro}</p>
      </div>
      {security ? (
        <div>
          <Setting
            title={t.password}
            heading={password}
            enabled={security.passwordEnabled}
            status={security.passwordEnabled ? t.passwordSet : t.passwordNotSet}
            description={security.passwordEnabled ? t.passwordOn : t.passwordOff}
            outcome={outcome === "passwordSaved" && t.passwordSaved}
            actions={
              !change && (
                <QuietButton onClick={() => open("password")}>
                  {security.passwordEnabled ? t.changePassword : t.createPassword}
                </QuietButton>
              )
            }
          >
            {change === "password" && (
              <PasswordForm
                {...shared}
                email={visitor.email}
                asksForFactor={security.mfaEnabled}
                onSaved={() => finish("passwordSaved", { passwordEnabled: true })}
              />
            )}
          </Setting>
          <Setting
            title={t.twoStep}
            heading={twoStep}
            enabled={security.mfaEnabled}
            status={security.mfaEnabled ? t.twoStepIsOn : t.twoStepIsOff}
            description={
              security.mfaEnabled ? (
                <>
                  <p>{t.twoStepOn}</p>
                  {!change && <p className="mt-2">{t.newPhone}</p>}
                </>
              ) : (
                t.twoStepOff
              )
            }
            outcome={outcome && outcome !== "passwordSaved" && t[outcome]}
            actions={
              !change &&
              (security.mfaEnabled ? (
                <>
                  <QuietButton onClick={() => open("replace-codes")}>
                    {t.newBackupCodes}
                  </QuietButton>
                  <QuietButton onClick={() => open("turn-off")}>{t.turnOff}</QuietButton>
                </>
              ) : (
                <QuietButton onClick={() => open("set-up")}>{t.setUp}</QuietButton>
              ))
            }
          >
            {change === "set-up" && (
              <TwoStepSetup
                {...shared}
                onEnabled={() => setSecurity({ ...security, mfaEnabled: true })}
                onCodesLost={() => {
                  setSecurity({ ...security, mfaEnabled: true });
                  open("recover-codes");
                }}
                onSaved={() => finish("twoStepEnabled")}
              />
            )}
            {(change === "replace-codes" || change === "recover-codes") && (
              <ReplaceBackupCodes
                {...shared}
                codesLost={change === "recover-codes"}
                onSaved={() => finish("codesReplaced")}
              />
            )}
            {change === "turn-off" && (
              <TurnOffTwoStep
                {...shared}
                onTurnedOff={() => finish("twoStepDisabled", { mfaEnabled: false })}
              />
            )}
          </Setting>
        </div>
      ) : failed ? (
        <div>
          <p role="alert" className="text-lg leading-relaxed">
            {t.securityUnavailable}
          </p>
          <QuietButton className="mt-6" onClick={() => setFailed(false)}>
            {messages[locale].retry}
          </QuietButton>
        </div>
      ) : (
        <output className="late block text-lg">{t.loadingSecurity}</output>
      )}
    </section>
  );
}
