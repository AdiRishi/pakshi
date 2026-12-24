import type { EmailMessage } from "./types.ts";

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };

/** The staff operations of the Email module, for clients that do not install the Runtime. */
export type ModuleOperations = {
  /** What a simulated environment has sent, oldest first. */
  testInbox: Declares<null, readonly EmailMessage[]>;
  clearTestInbox: Declares<null, null>;
  /** An unavailable test inbox makes every email fail, as an outage would. */
  setTestInbox: Declares<{ readonly available: boolean }, null>;
};
