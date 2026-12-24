import type * as Forms from "@repo/forms-contract/site";

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };
type Named = { readonly form: string };
type Received = { readonly receipt: string };

/** The staff operations of the Forms module, for clients that do not install the Runtime. */
export type ModuleOperations = {
  /** The forms this release offers. */
  list: Declares<null, readonly Forms.FormSummary[]>;
  draft: Declares<Named, Forms.Draft | null>;
  /** `version` is the draft this change is based on. */
  saveDraft: Declares<Named & Forms.Draft, Forms.DraftResult | null>;
  /** Publishes the reviewed version of the draft. */
  publish: Declares<Named & Pick<Forms.Draft, "version">, Forms.PublishResult | null>;
  inbox: Declares<Forms.InboxQuery, Forms.InboxPage>;
  unread: Declares<null, Pick<Forms.InboxPage, "unread">>;
  open: Declares<Received, Forms.SubmissionDetail | null>;
  mark: Declares<
    Received & { readonly read?: boolean; readonly archived?: boolean },
    { readonly marked: boolean }
  >;
  delete: Declares<Received, { readonly deleted: boolean }>;
  /** Sends a notification or webhook again after it has failed. */
  resend: Declares<Received & { readonly channel: Forms.Channel }, { readonly resent: boolean }>;
  retention: Declares<Named, Forms.Retention | null>;
  /** `previous` is the period staff saw. Nothing changes if someone else has replaced it. */
  setRetention: Declares<
    Named & Forms.Retention & { readonly previous: Forms.Retention["days"] },
    { readonly saved: boolean }
  >;
};
