import { createClientOnlyFn } from "@tanstack/react-start";
import { type ReactNode, useEffect, useState } from "react";

import { type AccountMessages, accountMessages } from "../account-messages";
import {
  type Authenticator,
  confirmTwoStep,
  getSecurity,
  refusal,
  replaceBackupCodes,
  startTwoStep,
  turnOffTwoStep,
} from "../auth";
import type { Locale } from "../locale";
import { CodeField, PasswordField, QuietButton, useAttempt } from "./account-fields";
import { AccountForm, StepTitle } from "./account-form";
import { Button } from "./button";
import { Stop } from "./stop";

export interface ChangeProps {
  locale: Locale;
  asksForPassword: boolean;
  onCancel: () => void;
  onSignedOut: () => void;
}

/** The reply can be lost after the server made the change. */
async function reachedAnyway(error: Error, mfaEnabled: boolean) {
  if (refusal(error) !== "unavailable") return false;
  return (await getSecurity()).mfaEnabled === mfaEnabled;
}

interface ConfirmChangeProps extends ChangeProps {
  submit: string;
  submitting: string;
  change: (password?: string) => Promise<void>;
  children?: ReactNode;
}

/** Asks for the password, if there is one, before a change to the account. */
export function ConfirmChange({
  locale,
  asksForPassword,
  onCancel,
  onSignedOut,
  submit,
  submitting,
  change,
  children,
}: ConfirmChangeProps) {
  const t = accountMessages[locale];
  const [password, setPassword] = useState("");
  const { pending, problem, attempt, reject } = useAttempt<"change">({ onSignedOut });

  function confirm() {
    if (asksForPassword && !password) return reject("current-password", "passwordMissing");
    attempt(
      "change",
      {
        field: "current-password",
        invalid: "passwordWrong",
        unavailable: "twoStepUnconfirmed",
        onInvalid: () => setPassword(""),
      },
      () => change(asksForPassword ? password : undefined),
    );
  }

  return (
    <AccountForm
      onSubmit={confirm}
      onCancel={onCancel}
      pending={pending !== null}
      submit={pending ? submitting : submit}
      t={t}
    >
      {children}
      {asksForPassword ? (
        <div className="mt-5 max-w-[26rem]">
          <PasswordField
            id="current-password"
            autoComplete="current-password"
            label={t.currentPassword}
            value={password}
            readOnly={pending !== null}
            onChange={setPassword}
            problem={problem}
            takesFocus
            t={t}
          />
        </div>
      ) : (
        problem && (
          <p role="alert" className="mt-2 font-medium text-red-800">
            {t.problems[problem.message]}
          </p>
        )
      )}
    </AccountForm>
  );
}

function CopyButton({ text, label, t }: { text: string; label: string; t: AccountMessages }) {
  const [status, setStatus] = useState<"copied" | "copyFailed" | null>(null);
  return (
    <>
      <QuietButton
        onClick={() => {
          navigator.clipboard
            .writeText(text)
            .then(() => setStatus("copied"))
            .catch(() => setStatus("copyFailed"));
        }}
      >
        {label}
      </QuietButton>
      <output className="order-last self-center font-medium">{status && t[status]}</output>
    </>
  );
}

function BackupCodes({
  codes,
  onSaved,
  t,
}: {
  codes: readonly string[];
  onSaved: () => void;
  t: AccountMessages;
}) {
  function download() {
    const file = new Blob([`${t.backupCodesFile}\n\n${codes.join("\n")}\n`], {
      type: "text/plain",
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = "weekend-walks-backup-codes.txt";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  return (
    <>
      <pre className="bg-foam mt-5 rounded-2xl px-4 py-5 font-mono text-[0.9375rem] leading-8 font-semibold sm:columns-2 sm:gap-8 sm:px-6">
        {codes.join("\n")}
      </pre>
      <div className="mt-4 flex flex-wrap gap-3">
        <CopyButton text={codes.join("\n")} label={t.copyCodes} t={t} />
        <QuietButton onClick={download}>{t.downloadCodes}</QuietButton>
      </div>
      <Button type="button" pending={false} className="mt-8 w-full sm:w-auto" onClick={onSaved}>
        {t.savedCodes}
      </Button>
    </>
  );
}

const quietZone = 4;

const drawQrCode = createClientOnlyFn(async (text: string) => {
  const { encode } = await import("uqr");
  const { data, size } = encode(text, { ecc: "M", border: 0 });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")))
    .join("");
  return {
    path,
    viewBox: [-quietZone, -quietZone, size + 2 * quietZone, size + 2 * quietZone].join(" "),
  };
});

function SetupKey({ uri, secret, t }: Omit<Authenticator, "backupCodes"> & { t: AccountMessages }) {
  const [qr, setQr] = useState<Awaited<ReturnType<typeof drawQrCode>> | "drawing" | "failed">(
    "drawing",
  );
  useEffect(() => {
    let current = true;
    drawQrCode(uri)
      .then((drawn) => current && setQr(drawn))
      .catch(() => current && setQr("failed"));
    return () => {
      current = false;
    };
  }, [uri]);
  return (
    <>
      <p className="mt-1">{qr === "failed" ? t.enterKeyHint : t.linkAppHint}</p>
      <div className="mt-5 mb-8 flex flex-wrap items-center gap-x-8 gap-y-5">
        {qr !== "failed" && (
          <div className="bg-foam size-52 rounded-2xl p-3">
            {qr !== "drawing" && (
              <svg
                role="img"
                aria-label={t.qrCode}
                viewBox={qr.viewBox}
                className="size-full rounded-lg bg-white [shape-rendering:crispEdges]"
              >
                <path d={qr.path} fill="currentColor" />
              </svg>
            )}
          </div>
        )}
        <div className="min-w-0 flex-1 basis-52">
          <p className="font-bold">{t.setupKey}</p>
          <p className="mt-1 mb-3 font-mono text-[0.9375rem] font-semibold">
            {secret.match(/.{1,4}/gu)?.join(" ")}
          </p>
          <div className="flex flex-wrap gap-3">
            <CopyButton text={secret} label={t.copyKey} t={t} />
          </div>
        </div>
      </div>
    </>
  );
}

interface TwoStepSetupProps extends ChangeProps {
  onEnabled: () => void;
  onSaved: () => void;
}

export function TwoStepSetup({ onEnabled, onSaved, ...change }: TwoStepSetupProps) {
  const { locale, onCancel, onSignedOut } = change;
  const t = accountMessages[locale];
  const [authenticator, setAuthenticator] = useState<Authenticator | null>(null);
  const [appCode, setAppCode] = useState("");
  const [enabled, setEnabled] = useState(false);
  const { pending, problem, attempt, reject } = useAttempt<"confirm">({ onSignedOut });

  function confirm() {
    if (appCode.length !== 6) return reject("app-code", "codeIncomplete");
    attempt(
      "confirm",
      {
        field: "app-code",
        invalid: "appCodeRefused",
        unavailable: "twoStepUnconfirmed",
        onInvalid: () => setAppCode(""),
      },
      async () => {
        try {
          await confirmTwoStep(appCode);
        } catch (error) {
          if (!(error instanceof Error) || !(await reachedAnyway(error, true))) throw error;
        }
        setEnabled(true);
        onEnabled();
      },
    );
  }

  return (
    <ol className="route trail sign-in">
      <Stop state={authenticator ? "passed" : "here"}>
        <StepTitle>{t.checkIdentity}</StepTitle>
        {!authenticator && (
          <ConfirmChange
            {...change}
            submit={t.continue}
            submitting={t.checking}
            change={async (password) => setAuthenticator(await startTwoStep(password))}
          >
            <p className="mt-1">{t.setUpHint}</p>
          </ConfirmChange>
        )}
      </Stop>
      <Stop state={enabled ? "passed" : authenticator ? "here" : "ahead"}>
        {authenticator ? (
          <StepTitle takesFocus={!enabled}>{t.linkApp}</StepTitle>
        ) : (
          <p>{t.linkApp}</p>
        )}
        {authenticator && !enabled && (
          <AccountForm
            onSubmit={confirm}
            onCancel={onCancel}
            pending={pending !== null}
            submit={pending ? t.turningOn : t.turnOn}
            t={t}
          >
            <SetupKey uri={authenticator.uri} secret={authenticator.secret} t={t} />
            <div className="max-w-[26rem]">
              <CodeField
                id="app-code"
                label={t.appCode}
                value={appCode}
                readOnly={pending !== null}
                onChange={setAppCode}
                problem={problem}
                t={t}
              />
            </div>
          </AccountForm>
        )}
      </Stop>
      <Stop state={enabled ? "here" : "ahead"}>
        {authenticator && enabled ? (
          <>
            <StepTitle takesFocus>{t.saveBackupCodes}</StepTitle>
            <p className="mt-1">{t.backupCodesHint}</p>
            <BackupCodes codes={authenticator.backupCodes} onSaved={onSaved} t={t} />
          </>
        ) : (
          <p>{t.saveBackupCodes}</p>
        )}
      </Stop>
    </ol>
  );
}

export function ReplaceBackupCodes({ onSaved, ...change }: ChangeProps & { onSaved: () => void }) {
  const t = accountMessages[change.locale];
  const [codes, setCodes] = useState<string[] | null>(null);
  return (
    <ol className="route trail sign-in">
      <Stop state="here">
        <StepTitle>{codes ? t.saveBackupCodes : t.newBackupCodes}</StepTitle>
        {codes ? (
          <>
            <p className="mt-1">{t.newBackupCodesHint}</p>
            <BackupCodes codes={codes} onSaved={onSaved} t={t} />
          </>
        ) : (
          <ConfirmChange
            {...change}
            submit={t.makeCodes}
            submitting={t.makingCodes}
            change={async (password) => setCodes(await replaceBackupCodes(password))}
          >
            <p className="mt-1">{t.replaceCodesHint}</p>
          </ConfirmChange>
        )}
      </Stop>
    </ol>
  );
}

export function TurnOffTwoStep({
  onTurnedOff,
  ...change
}: ChangeProps & { onTurnedOff: () => void }) {
  const t = accountMessages[change.locale];
  return (
    <ol className="route trail sign-in">
      <Stop state="here">
        <StepTitle>{t.confirmTurnOff}</StepTitle>
        <ConfirmChange
          {...change}
          submit={t.turnOff}
          submitting={t.turningOff}
          change={async (password) => {
            try {
              await turnOffTwoStep(password);
            } catch (error) {
              if (!(error instanceof Error) || !(await reachedAnyway(error, false))) throw error;
            }
            onTurnedOff();
          }}
        >
          <p className="mt-1">{t.turnOffHint}</p>
        </ConfirmChange>
      </Stop>
    </ol>
  );
}
