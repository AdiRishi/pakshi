import { createClientOnlyFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";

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
import {
  CodeField,
  FactorField,
  QuietButton,
  factorIncomplete,
  factorRefused,
  noFactor,
  readFactor,
  useAttempt,
} from "./account-fields";
import { AccountForm, StepTitle } from "./account-form";
import { Button } from "./button";
import { RequestSecurityCode, ResendSecurityCode } from "./security-code";
import { Stop } from "./stop";

interface ChangeProps {
  locale: Locale;
  onCancel: () => void;
  onSignedOut: () => void;
}

/** The reply to a one-use code can be lost after the server made the change. */
async function reachedAnyway(error: Error, mfaEnabled: boolean) {
  if (refusal(error) !== "unavailable") return false;
  return (await getSecurity()).mfaEnabled === mfaEnabled;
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

function SetupKey({ uri, secret, t }: Authenticator & { t: AccountMessages }) {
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
  onCodesLost: () => void;
  onSaved: () => void;
}

export function TwoStepSetup({
  locale,
  onCancel,
  onSignedOut,
  onEnabled,
  onCodesLost,
  onSaved,
}: TwoStepSetupProps) {
  const t = accountMessages[locale];
  const [sent, setSent] = useState(false);
  const [emailedCode, setEmailedCode] = useState("");
  const [expired, setExpired] = useState(false);
  const [authenticator, setAuthenticator] = useState<Authenticator | null>(null);
  const [appCode, setAppCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const { pending, problem, attempt, reject } = useAttempt<"verify" | "confirm">({
    onSignedOut,
  });

  function verify() {
    if (emailedCode.length !== 6) return reject("security-code", "codeIncomplete");
    attempt(
      "verify",
      {
        field: "security-code",
        invalid: "codeInvalid",
        unavailable: "changeUnconfirmed",
        onInvalid: () => setEmailedCode(""),
      },
      async () => setAuthenticator(await startTwoStep(emailedCode)),
    );
  }

  function confirm() {
    if (appCode.length !== 6) return reject("app-code", "codeIncomplete");
    attempt(
      "confirm",
      {
        field: "app-code",
        invalid: "appCodeRefused",
        unavailable: "factorUnconfirmed",
        onInvalid: () => setAppCode(""),
      },
      async () => {
        let confirmed;
        try {
          confirmed = await confirmTwoStep(appCode);
        } catch (error) {
          if (!(error instanceof Error) || !(await reachedAnyway(error, true))) throw error;
          return onCodesLost();
        }
        if (!confirmed) {
          if ((await getSecurity()).mfaEnabled) return onCodesLost();
          setExpired(true);
        } else {
          setCodes(confirmed);
          onEnabled();
        }
        setAuthenticator(null);
      },
    );
  }

  if (expired)
    return (
      <div>
        <p role="alert">{t.setupExpired}</p>
        <QuietButton className="mt-4" onClick={onCancel}>
          {t.cancel}
        </QuietButton>
      </div>
    );
  const verified = authenticator !== null || codes !== null;
  return (
    <ol className="route trail sign-in">
      <Stop state={verified ? "passed" : "here"}>
        <StepTitle>{t.checkEmail}</StepTitle>
        {!verified && !sent && (
          <RequestSecurityCode
            purpose="enroll"
            locale={locale}
            onSent={() => setSent(true)}
            onCancel={onCancel}
            onSignedOut={onSignedOut}
          />
        )}
        {!verified && sent && (
          <AccountForm
            onSubmit={verify}
            onCancel={onCancel}
            pending={pending !== null}
            submit={pending ? t.checking : t.continue}
            t={t}
          >
            <div className="mt-4 max-w-[26rem]">
              <CodeField
                id="security-code"
                label={t.emailedCode}
                value={emailedCode}
                readOnly={pending !== null}
                onChange={setEmailedCode}
                problem={problem}
                takesFocus
                t={t}
              />
              <ResendSecurityCode
                purpose="enroll"
                locale={locale}
                busy={pending !== null}
                onSent={() => setEmailedCode("")}
                onSignedOut={onSignedOut}
              />
            </div>
          </AccountForm>
        )}
      </Stop>
      <Stop state={codes ? "passed" : authenticator ? "here" : "ahead"}>
        {authenticator || codes ? (
          <StepTitle takesFocus={authenticator !== null}>{t.linkApp}</StepTitle>
        ) : (
          <p>{t.linkApp}</p>
        )}
        {authenticator && (
          <AccountForm
            onSubmit={confirm}
            onCancel={onCancel}
            pending={pending !== null}
            submit={pending ? t.turningOn : t.turnOn}
            t={t}
          >
            <SetupKey {...authenticator} t={t} />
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
      <Stop state={codes ? "here" : "ahead"}>
        {codes ? (
          <>
            <StepTitle takesFocus>{t.saveBackupCodes}</StepTitle>
            <p className="mt-1">{t.backupCodesHint}</p>
            <BackupCodes codes={codes} onSaved={onSaved} t={t} />
          </>
        ) : (
          <p>{t.saveBackupCodes}</p>
        )}
      </Stop>
    </ol>
  );
}

interface ReplaceBackupCodesProps extends ChangeProps {
  /** Setup finished, but its reply never showed the visitor their first codes. */
  codesLost: boolean;
  onSaved: () => void;
}

export function ReplaceBackupCodes({
  locale,
  codesLost,
  onCancel,
  onSignedOut,
  onSaved,
}: ReplaceBackupCodesProps) {
  const t = accountMessages[locale];
  const [factor, setFactor] = useState(noFactor);
  const [codes, setCodes] = useState<string[] | null>(null);
  const { pending, problem, attempt, reject } = useAttempt<"replace">({ onSignedOut });

  function replace() {
    const proof = readFactor(factor);
    if (!proof) return reject(factor.kind, factorIncomplete(factor));
    attempt(
      "replace",
      {
        field: factor.kind,
        invalid: factorRefused(factor),
        unavailable: "factorUnconfirmed",
        onInvalid: () => setFactor({ ...factor, value: "" }),
      },
      async () => setCodes(await replaceBackupCodes(proof)),
    );
  }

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
          <AccountForm
            onSubmit={replace}
            onCancel={onCancel}
            pending={pending !== null}
            submit={pending ? t.makingCodes : t.makeCodes}
            t={t}
          >
            <p className="mt-1 mb-5">{codesLost ? t.codesLost : t.replaceCodesHint}</p>
            <div className="max-w-[26rem]">
              <FactorField
                factor={factor}
                onChange={setFactor}
                pending={pending !== null}
                problem={problem}
                t={t}
              />
            </div>
          </AccountForm>
        )}
      </Stop>
    </ol>
  );
}

interface TurnOffTwoStepProps extends ChangeProps {
  onTurnedOff: () => void;
}

export function TurnOffTwoStep({
  locale,
  onCancel,
  onSignedOut,
  onTurnedOff,
}: TurnOffTwoStepProps) {
  const t = accountMessages[locale];
  const [factor, setFactor] = useState(noFactor);
  const { pending, problem, attempt, reject } = useAttempt<"turn-off">({ onSignedOut });

  function turnOff() {
    const proof = readFactor(factor);
    if (!proof) return reject(factor.kind, factorIncomplete(factor));
    attempt(
      "turn-off",
      {
        field: factor.kind,
        invalid: factorRefused(factor),
        unavailable: "factorUnconfirmed",
        onInvalid: () => setFactor({ ...factor, value: "" }),
      },
      async () => {
        try {
          await turnOffTwoStep(proof);
        } catch (error) {
          if (!(error instanceof Error) || !(await reachedAnyway(error, false))) throw error;
        }
        onTurnedOff();
      },
    );
  }

  return (
    <ol className="route trail sign-in">
      <Stop state="here">
        <StepTitle>{t.confirmTurnOff}</StepTitle>
        <AccountForm
          onSubmit={turnOff}
          onCancel={onCancel}
          pending={pending !== null}
          submit={pending ? t.turningOff : t.turnOff}
          t={t}
        >
          <p className="mt-1 mb-5">{t.turnOffHint}</p>
          <div className="max-w-[26rem]">
            <FactorField
              factor={factor}
              onChange={setFactor}
              pending={pending !== null}
              problem={problem}
              t={t}
            />
          </div>
        </AccountForm>
      </Stop>
    </ol>
  );
}
