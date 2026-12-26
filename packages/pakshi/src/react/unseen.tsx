import type { ReactNode } from "react";

/** What is wrong and stands nowhere else in a form, so that nothing goes wrong in silence. */
export const Unseen = ({ messages }: { readonly messages: readonly string[] }): ReactNode =>
  messages.length > 0 && (
    <div role="alert">
      {messages.map((one) => (
        <p key={one}>{one}</p>
      ))}
    </div>
  );
