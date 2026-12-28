import type { ReactNode } from "react";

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
