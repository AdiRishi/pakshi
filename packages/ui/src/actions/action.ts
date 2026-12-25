import type { ReactElement, ReactNode } from "react";

/**
 * What can't be taken back, reaches somebody outside, or changes what somebody may do ("allow").
 * "stop" ends something for good and takes nothing away, such as trying to send an email.
 */
export type Seriousness = "delete" | "refund" | "charge" | "send" | "publish" | "allow" | "stop";

/** The mark that a person has to do this themselves. They read the sentence, and an agent stops at it. */
export interface NeedsPerson {
  readonly kind: Seriousness;
  /** What happens, as a whole sentence, such as "Rohan Kulkarni gets ₹500 back on their card." */
  readonly consequence: string;
}

export interface Question extends NeedsPerson {
  /** Such as "Refund ₹500?" */
  readonly question: string;
  /** What the button says that agrees, such as "Refund ₹500". */
  readonly confirm: string;
}

interface Labelled {
  readonly label: string;
  /** What it belongs to, if a page has several with this label. It is only heard. */
  readonly about?: string;
  readonly icon?: ReactNode;
  readonly isDisabled?: boolean;
}

export interface DoAction extends Labelled {
  /** A promise keeps the button busy. If it fails, the reader is told why. */
  readonly onAction: () => void | Promise<void>;
  /** Is asked first. Everything that deletes, sends, publishes or moves money needs it. */
  readonly asks?: Question | undefined;
}

export interface LinkAction extends Labelled {
  /** The link of the app's router without its content, such as `<Link to="/orders" />`. */
  readonly link: ReactElement;
}

export type Action = DoAction | LinkAction;

/** Whether it takes something away, which shows in red. */
export const isDestructive = (kind: Seriousness | undefined) =>
  kind === "delete" || kind === "refund";
