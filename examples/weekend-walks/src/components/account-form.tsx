import { type ReactNode, useEffect, useRef } from "react";

import type { AccountMessages } from "../account-messages";
import { TextButton } from "./account-fields";
import { Button } from "./button";

interface StepTitleProps {
  children: string;
  /** Set where the control that led here is gone, so keyboard focus has somewhere to land. */
  takesFocus?: boolean;
}

export function StepTitle({ children, takesFocus = false }: StepTitleProps) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takesFocus) title.current?.focus();
  }, [takesFocus]);
  return (
    <h4
      ref={title}
      tabIndex={-1}
      className="text-[1.375rem] leading-snug font-bold tracking-[-0.03em] outline-none"
    >
      {children}
    </h4>
  );
}

interface AccountFormProps {
  onSubmit: () => void;
  onCancel: () => void;
  pending: boolean;
  submit: string;
  children?: ReactNode;
  t: AccountMessages;
}

export function AccountForm({
  onSubmit,
  onCancel,
  pending,
  submit,
  children,
  t,
}: AccountFormProps) {
  return (
    <form
      method="post"
      noValidate
      className="[&_label]:text-lg [&_label]:tracking-tight"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
        <Button pending={pending} className="grow sm:grow-0">
          {submit}
        </Button>
        <TextButton pending={pending} onClick={onCancel}>
          {t.cancel}
        </TextButton>
      </div>
    </form>
  );
}
