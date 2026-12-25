import { Failed } from "@repo/ui";

interface UnreachableProps {
  error: Error;
  onRetry: () => Promise<object>;
}

/** Studio itself couldn't load, so there is no menu to go on from. */
export const Unreachable = ({ error, onRetry }: UnreachableProps) => (
  <main className="px-6">
    <Failed
      error={error}
      onRetry={async () => {
        await onRetry();
      }}
    />
  </main>
);
