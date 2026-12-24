import { useHydrated } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { visitors } from "../sign-in";

export function SignIn({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const hydrated = useHydrated();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step === "code") input.current?.focus();
  }, [step]);

  const isEmail = step === "email";

  async function proceed() {
    const { error } = isEmail
      ? await visitors.emailOtp.sendVerificationOtp({ email, type: "sign-in" })
      : await visitors.signIn.emailOtp({ email, otp: code });
    if (error?.status === 429) return "Too many attempts. Wait five minutes, then try again.";
    if (error && error.status < 500) {
      return isEmail
        ? "Check your email address, then try again."
        : "That code is wrong or has expired. Check it, or use a new one.";
    }
    if (error) throw new Error(error.message);
    if (isEmail) setStep("code");
    else await onSignedIn();
    return "";
  }

  function settle(found: string) {
    setProblem(found);
    if (found) input.current?.focus();
    setPending(false);
  }

  function submit() {
    if (pending) return;
    setPending(true);
    setProblem("");
    proceed()
      .then(settle)
      .catch(() => settle("We could not reach sign-in. Check your connection and try again."));
  }

  return (
    <form
      method="post"
      className="max-w-[26rem]"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {!isEmail && (
        <p className="mb-6 text-lg">
          We sent a six-digit code to <strong>{email}</strong>.
        </p>
      )}
      <label htmlFor={step} className="text-lg font-semibold">
        {isEmail ? "Email address" : "Code"}
      </label>
      <input
        ref={input}
        key={step}
        id={step}
        type={isEmail ? "email" : "text"}
        inputMode={isEmail ? "email" : "numeric"}
        autoComplete={isEmail ? "email" : "one-time-code"}
        pattern={isEmail ? undefined : "[0-9]{6}"}
        title={isEmail ? undefined : "Enter the six digits from the email"}
        required
        className="field"
        value={isEmail ? email : code}
        readOnly={!hydrated || pending}
        aria-invalid={problem !== ""}
        aria-describedby={problem ? "sign-in-problem" : undefined}
        onChange={(event) => (isEmail ? setEmail : setCode)(event.target.value.trim())}
      />
      {problem && (
        <p id="sign-in-problem" role="alert" className="text-signal mt-3 font-medium">
          {problem}
        </p>
      )}
      <button type="submit" className="button mt-6 w-full" disabled={!hydrated || pending}>
        {isEmail
          ? pending
            ? "Sending your code"
            : "Email me a code"
          : pending
            ? "Signing you in"
            : "Sign in"}
      </button>
      {!isEmail && !pending && (
        <button
          type="button"
          className="link mt-5 cursor-pointer font-medium"
          onClick={() => {
            setCode("");
            setProblem("");
            setStep("email");
          }}
        >
          Change email or get a new code
        </button>
      )}
    </form>
  );
}
