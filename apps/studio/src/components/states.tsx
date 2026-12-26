import { StaffRefusal } from "@repo/staff-client";
import type { ReactNode } from "react";

import { useExplain } from "../errors.ts";
import { useWords } from "../i18n/words.ts";
import { Button } from "./button.tsx";
import { words } from "./words.ts";

interface EmptyProps {
  title: string;
  help?: ReactNode;
  children?: ReactNode;
}

export const Empty = ({ title, help, children }: EmptyProps) => (
  <div className="grid justify-items-start gap-1.5 py-10">
    <p className="text-lg font-semibold text-balance">{title}</p>
    {help && <p className="text-muted-foreground max-w-[60ch] text-pretty">{help}</p>}
    {children && <div className="mt-4 flex flex-wrap gap-2">{children}</div>}
  </div>
);

export function LoadFailed({
  error,
  retry,
}: {
  error: Error;
  retry: () => Promise<object> | Promise<void>;
}) {
  const text = useWords(words);
  const explain = useExplain();
  // Trying again changes nothing for somebody whose role doesn't include this.
  if (error instanceof StaffRefusal && error.code === "not_allowed")
    return <Empty title={text.notFound} help={error.message} />;
  return (
    <div role="alert">
      <Empty title={text.notLoaded} help={explain(error)}>
        <Button
          onClick={() => {
            retry().catch(reportError);
          }}
        >
          {text.retry}
        </Button>
      </Empty>
    </div>
  );
}

/** Stays invisible for a moment so that a fast answer doesn't flash placeholders. */
export function Loading({ rows }: { rows: number }) {
  const text = useWords(words);
  return (
    <output className="animate-late block py-4">
      <span className="sr-only">{text.loading}</span>
      {Array.from({ length: rows }, (_, row) => (
        <span key={row} className="grid gap-2 py-3">
          <span className="bg-line block h-3.5 w-2/5 rounded" />
          <span className="bg-wash block h-3 w-3/5 rounded" />
        </span>
      ))}
    </output>
  );
}

export const Alert = ({ children }: { children: ReactNode }) => (
  <div
    role="alert"
    className="bg-danger-wash text-danger rounded-lg px-3.5 py-2.5 text-pretty whitespace-pre-line"
  >
    {children}
  </div>
);

const tones = {
  plain: "bg-wash",
  attention: "bg-beak-wash text-beak-ink",
};

/** Something to know before going on, with what to do about it. */
export const Notice = ({
  tone = "plain",
  children,
  action,
}: {
  tone?: keyof typeof tones;
  children: ReactNode;
  action?: ReactNode;
}) => (
  <div
    className={`${tones[tone]} flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl px-4 py-3`}
  >
    <div className="min-w-[15rem] flex-1 text-pretty">{children}</div>
    {action && <div className="flex flex-wrap gap-2">{action}</div>}
  </div>
);
