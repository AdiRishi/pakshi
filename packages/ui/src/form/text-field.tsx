import { Input } from "@ui-sdk/react/input";
import {
  PasswordInput,
  PasswordInputControl,
  PasswordInputToggle,
} from "@ui-sdk/react/password-input";
import { Textarea } from "@ui-sdk/react/textarea";
import { useRef, useState, type HTMLInputAutoCompleteAttribute } from "react";

import { useUi } from "../app/context.ts";
import { Field, frameOf, type FieldProps } from "./field.tsx";
import { type Piece, Pieces, usePutIn } from "./pieces.tsx";
import { Unreadable } from "./unreadable.tsx";
import { useHasLeft } from "./use-has-left.ts";

interface TextFieldProps extends FieldProps<string> {
  type?: "text" | "email" | "url" | "tel";
  placeholder?: string;
  maxLength?: number;
  /** The language that somebody writes in, for the spelling check and for screen readers. */
  lang?: string | undefined;
  autoComplete?: HTMLInputAutoCompleteAttribute;
  /** Can be read and copied, and a password manager takes it as the name of the account. */
  isReadOnly?: boolean;
  /** Keeps the form from being sent, and says why once somebody has left the field. */
  unreadable?: string | undefined;
  /** What they can put in at the cursor. */
  pieces?: readonly Piece[];
  /**
   * For a field that a scanner types into. It can have the focus on a phone without its keyboard, which
   * would cover half of the page. A finger in the field opens the keyboard. Whatever comes next replaces
   * what is in it, because a scanner would type its number behind the old one.
   */
  isScanned?: boolean;
}

/** Says that a text is too long. The browser would cut off the end of a pasted one in silence. */
function TooLong({ text, maxLength = Infinity }: { text: string; maxLength?: number }) {
  const { texts } = useUi();
  const extra = text.length - maxLength;
  return extra > 0 && <Unreadable>{texts.form.tooLong(extra)}</Unreadable>;
}

export const TextField = ({
  type = "text",
  placeholder,
  maxLength,
  lang,
  autoComplete = "off",
  isReadOnly = false,
  unreadable,
  pieces = [],
  isScanned = false,
  ...field
}: TextFieldProps) => {
  const [isTouched, setIsTouched] = useState(false);
  const isJustFocused = useRef(false);
  const { hasLeft, onBlur } = useHasLeft();
  const { control, putIn } = usePutIn<HTMLInputElement>(field);
  return (
    <Field
      {...frameOf(field)}
      tool={
        pieces.length ? (
          <Pieces about={field.label} pieces={pieces} onPick={putIn} control={control} />
        ) : undefined
      }
    >
      <Input
        ref={control}
        onBlur={onBlur}
        type={type}
        value={field.value}
        onValueChange={(value) => field.onChange(value)}
        aria-required={field.isRequired}
        placeholder={placeholder}
        autoComplete={autoComplete}
        readOnly={isReadOnly}
        inputMode={isScanned && !isTouched ? "none" : undefined}
        onPointerDown={() => setIsTouched(true)}
        {...(isScanned && {
          onFocus: (event) => {
            isJustFocused.current = true;
            event.currentTarget.select();
          },
          // The first click puts the cursor somewhere after that, and only the second one is meant to.
          onClick: (event) => {
            if (isJustFocused.current) event.currentTarget.select();
            isJustFocused.current = false;
          },
        })}
        {...(autoComplete === "one-time-code" && { autoCapitalize: "none", spellCheck: false })}
        // An address has its own direction, also between Arabic words.
        lang={lang}
        dir={type === "text" ? "auto" : "ltr"}
        className="text-start"
      />
      <TooLong text={field.value} maxLength={maxLength} />
      {unreadable !== undefined && (
        <Unreadable isShown={hasLeft && field.value !== ""}>{unreadable}</Unreadable>
      )}
    </Field>
  );
};

interface LongTextFieldProps extends FieldProps<string> {
  rows?: number;
  /** Shows how much room is left. */
  maxLength?: number;
  lang?: string | undefined;
  pieces?: readonly Piece[];
}

/** A text of several lines, which grows with what somebody writes. */
export function LongTextField({
  rows = 3,
  maxLength,
  lang,
  pieces = [],
  hint,
  ...field
}: LongTextFieldProps) {
  const { control, putIn } = usePutIn<HTMLTextAreaElement>(field);
  return (
    <Field
      {...frameOf(field)}
      tool={
        pieces.length ? (
          <Pieces about={field.label} pieces={pieces} onPick={putIn} control={control} />
        ) : undefined
      }
      hint={
        maxLength === undefined ? (
          hint
        ) : (
          <span className="flex justify-between gap-4">
            <span>{hint}</span>
            <span className="tabular-nums">{`${field.value.length} / ${maxLength}`}</span>
          </span>
        )
      }
    >
      <Textarea
        ref={control}
        lang={lang}
        autoResize
        rows={rows}
        value={field.value}
        onValueChange={(value) => field.onChange(value)}
        aria-required={field.isRequired}
        dir="auto"
      />
      <TooLong text={field.value} maxLength={maxLength} />
    </Field>
  );
}

interface PasswordFieldProps extends FieldProps<string> {
  autoComplete: "current-password" | "new-password";
}

export function PasswordField({ autoComplete, ...field }: PasswordFieldProps) {
  const { texts } = useUi();
  return (
    <Field {...frameOf(field)}>
      <PasswordInput
        value={field.value}
        onValueChange={(value) => field.onChange(value)}
        autoComplete={autoComplete}
      >
        <PasswordInputControl aria-required={field.isRequired} dir="ltr" />
        <PasswordInputToggle aria-label={texts.form.showPassword} />
      </PasswordInput>
    </Field>
  );
}
