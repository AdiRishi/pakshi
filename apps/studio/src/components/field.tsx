import clsx from "clsx";
import { Eye, EyeOff } from "lucide-react";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

export const controlClass =
  "h-11 w-full min-w-0 rounded-lg bg-raised px-3 text-base text-ink ring-1 ring-control ring-inset transition-shadow placeholder:text-muted [&:is(input,textarea):read-only]:bg-wash focus:ring-2 focus:ring-accent focus:outline-none disabled:bg-wash disabled:text-muted aria-invalid:ring-2 aria-invalid:ring-danger lg:h-9";

export interface FieldProps {
  label: string;
  /** A short remark on the label's own line. */
  tag?: ReactNode;
  help?: ReactNode;
  error?: string | undefined;
}

export interface ControlProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": boolean;
}

export function Field({
  label,
  tag,
  help,
  error,
  children,
}: FieldProps & { children: (control: ControlProps) => ReactNode }) {
  const id = useId();
  const note = error ?? help;
  return (
    <div className="grid grid-cols-1 gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        {tag && <span className="text-muted text-sm">{tag}</span>}
      </div>
      {children({
        id,
        "aria-describedby": note ? `${id}-note` : undefined,
        "aria-invalid": error !== undefined,
      })}
      {note && (
        <p
          id={`${id}-note`}
          className={clsx(
            "text-sm text-pretty",
            error === undefined ? "text-muted" : "text-danger",
          )}
        >
          {note}
        </p>
      )}
    </div>
  );
}

type TextFieldProps = FieldProps & Omit<ComponentProps<"input">, "id" | "className">;

export function TextField({ label, tag, help, error, ...props }: TextFieldProps) {
  return (
    <Field label={label} tag={tag} help={help} error={error}>
      {(control) => <input {...props} {...control} className={controlClass} />}
    </Field>
  );
}

/** The Runtime refuses a shorter one. */
export const shortestPassword = 12;

export function PasswordField({ label, tag, help, error, ...props }: TextFieldProps) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <Field label={label} tag={tag} help={help} error={error}>
      {(control) => (
        <div className="relative">
          <input
            {...props}
            {...control}
            type={visible ? "text" : "password"}
            className={clsx(controlClass, "pr-11")}
          />
          <button
            type="button"
            className="text-muted hover:text-ink absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg"
            aria-label={t(visible ? "signIn.hidePassword" : "signIn.showPassword")}
            onClick={() => setVisible(!visible)}
          >
            <Icon aria-hidden className="size-4.5" />
          </button>
        </div>
      )}
    </Field>
  );
}
