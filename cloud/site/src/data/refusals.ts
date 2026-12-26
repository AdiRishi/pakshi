import { Refused } from "@repo/cloud-contract";
import { type RefusalCode, refused } from "pakshi";

/** Turns only the named refusals into errors for the person who asked. */
export const failWith =
  (reason: string | (() => Error), ...codes: [RefusalCode, ...RefusalCode[]]) =>
  (cause: unknown): never => {
    if (!refused(cause, ...codes)) throw cause;
    throw typeof reason === "string" ? new Refused({ reason }) : reason();
  };

export const ignore = (code: RefusalCode) => (cause: unknown) => {
  if (!refused(cause, code)) throw cause;
};
