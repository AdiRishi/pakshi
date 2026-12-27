import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import type { Action } from "../actions/action.ts";
import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import type { Tone } from "./mark.tsx";

interface EmptyProps {
  /** Such as "No orders yet". */
  title: string;
  /** What comes here, or what somebody can do about it. */
  children?: ReactNode;
  action?: Action | undefined;
}

export const Empty = ({ title, children, action }: EmptyProps) => (
  <div className="ui-panel ui-state flex flex-col items-start gap-1.5">
    <h2 className="text-base">{title}</h2>
    {children !== undefined && (
      <div className="text-muted-foreground max-w-prose text-pretty">{children}</div>
    )}
    {action && (
      <div className="mt-2.5">
        <Button {...action} />
      </div>
    )}
  </div>
);

/** Grey lines where text will be. They wait a moment, so that a quick answer doesn't flicker. */
export function Loading({ lines = 5 }: { lines?: number }) {
  const { texts } = useUi();
  return (
    <output aria-label={texts.loading} className="ui-panel ui-late grid gap-3">
      {Array.from({ length: lines }, (_, line) => (
        <span
          key={line}
          className="bg-muted rounded-ui block h-4 motion-safe:animate-pulse"
          style={{ width: `${[92, 78, 85, 64, 71][line % 5]}%` }}
        />
      ))}
    </output>
  );
}

interface FailedProps {
  error: Error;
  onRetry?: (() => void | Promise<void>) | undefined;
}

export function Failed({ error, onRetry }: FailedProps) {
  const { texts, explain } = useUi();
  return (
    <div role="alert" className="ui-panel ui-state flex flex-col items-start gap-1.5">
      <h2 className="flex items-center gap-2 text-base">
        <CircleAlert aria-hidden className="text-destructive size-4" />
        {texts.failed}
      </h2>
      <p className="text-muted-foreground max-w-prose">{explain(error)}</p>
      {onRetry && (
        <div className="mt-2.5">
          <Button label={texts.tryAgain} onAction={onRetry} />
        </div>
      )}
    </div>
  );
}

interface LoadedProps<Data> {
  /** What a query knows, such as the result of `useQuery`. */
  from: {
    readonly data: Data | undefined;
    readonly error: Error | null;
    readonly refetch: () => Promise<{ readonly error: Error | null }>;
  };
  children: (data: Data) => ReactNode;
}

/** Shows what a query brings, and until then that it loads or why it failed. */
export function Loaded<Data>({ from: { data, error, refetch }, children }: LoadedProps<Data>) {
  // What is there stays on the screen, also when asking for it again fails.
  if (data !== undefined) return children(data);
  if (!error) return <Loading />;
  return (
    <Failed
      error={error}
      onRetry={async () => {
        await refetch();
      }}
    />
  );
}

const noticeIcons = {
  neutral: <Info aria-hidden />,
  waiting: <TriangleAlert aria-hidden />,
  good: <CircleCheck aria-hidden />,
  bad: <CircleAlert aria-hidden />,
};

interface ProgressBarProps {
  /** What is on its way, for somebody who hears it. */
  label: string;
  done: number;
  of: number;
}

/** How far something is that takes a while. */
export const ProgressBar = ({ label, done, of }: ProgressBarProps) => (
  <Progress value={done} max={of} aria-label={label} className="mt-2">
    <ProgressTrack className="h-1">
      <ProgressIndicator />
    </ProgressTrack>
  </Progress>
);

interface NoticeProps {
  tone?: Tone;
  title?: string;
  children: ReactNode;
  actions?: readonly Action[];
}

/** Something to know about this page, until it isn't true any more. A toast is for what just happened. */
export const Notice = ({ tone = "neutral", title, children, actions = [] }: NoticeProps) => (
  <div
    role={tone === "bad" ? "alert" : undefined}
    data-tone={tone}
    className="ui-notice rounded-panel flex flex-wrap items-start gap-x-3 gap-y-2 p-3 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0"
  >
    {noticeIcons[tone]}
    <div className="min-w-0 flex-1 basis-56 text-pretty">
      {title !== undefined && <p className="font-semibold">{title}</p>}
      {children}
    </div>
    {actions.length > 0 && (
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <Button key={action.label} {...action} />
        ))}
      </div>
    )}
  </div>
);
