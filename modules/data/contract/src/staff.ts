import type {
  ActionResult,
  CommitResult,
  EntriesInput,
  EntryTitle,
  GetInput,
  ListInput,
  RecordPage,
  StaffAction,
  StaffCollection,
  StoredRecord,
  Values,
} from "./types.ts";

type Declares<Input, Output> = { input?: (input: Input) => void; output?: Output };

/** The staff operations of the Data module, for clients that do not install the Runtime. */
export type ModuleOperations = {
  collections: Declares<null, readonly StaffCollection[]>;
  list: Declares<ListInput, RecordPage>;
  get: Declares<GetInput, StoredRecord | null>;
  create: Declares<
    {
      readonly collection: string;
      /** The same when a save is repeated after a lost reply, and new for every other record. */
      readonly key: string;
      readonly values: Values;
    },
    CommitResult
  >;
  update: Declares<
    {
      readonly collection: string;
      readonly id: string;
      readonly version: string;
      readonly changes: Values;
    },
    CommitResult
  >;
  delete: Declares<
    { readonly collection: string; readonly id: string; readonly version: string },
    CommitResult
  >;
  action: Declares<StaffAction, ActionResult>;
  entries: Declares<EntriesInput, readonly EntryTitle[]>;
};
