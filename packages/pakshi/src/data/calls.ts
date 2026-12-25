import type { DataCalls } from "@repo/data/contract";

type DataCall = typeof DataCalls extends { readonly requests: ReadonlyMap<string, infer Call> }
  ? Call
  : never;

/** What the Runtime's data module takes for one of its calls. */
export type DataInput<Name extends DataCall["_tag"]> = Extract<
  DataCall,
  { readonly _tag: Name }
>["payloadSchema"]["Type"];
