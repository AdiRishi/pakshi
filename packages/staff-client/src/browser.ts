import type { FieldDefinition, Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type { JsonObject } from "@repo/module/site";

import type { BrowserCall, SignInCall } from "./contracts.ts";

// Keep recursive values named while expanding the schemas into plain browser types.
interface BrowserFields {
  readonly [name: string]: Readonly<ReturnType<typeof field>>;
}
type Plain<T> = [Json] extends [T]
  ? Json
  : T extends Fields
    ? string extends keyof T
      ? BrowserFields
      : T
    : T extends object
      ? { [K in keyof T]: Plain<T[K]> }
      : T;

type Operations<Calls extends BrowserCall | SignInCall> = {
  [C in Calls as C["_tag"]]: {
    input: Plain<C["payloadSchema"]["Encoded"]>;
    output: Plain<C["successSchema"]["Encoded"]>;
  };
};

// Spreading these types makes tsc emit the actual properties in the declaration. Otherwise
// the SDK bundles the entire Effect schema and RPC types behind each operation.
declare const definition: Plain<FieldDefinition>;
declare const calls: Operations<BrowserCall>;
declare const signIn: Operations<SignInCall>;
const field = () => ({ ...definition });
const actions = () => ({ ...calls });
const beforeSignIn = () => ({ ...signIn });

type Calls = ReturnType<typeof actions>;
type SignIn = ReturnType<typeof beforeSignIn>;

export type RecordControls = Pick<
  Calls["records.list"]["output"]["items"][number],
  "actions" | "version" | "can"
>;

export interface CallOptions {
  readonly files?: readonly File[];
  readonly signal?: AbortSignal;
}

/** Show the label and input to the staff member before confirming the action. */
export interface ModuleActionReview {
  readonly page: string;
  readonly call: string;
  readonly input: JsonObject;
  readonly label: string;
  /** Keep this single-use confirmation in the staff app, out of the module page. */
  readonly confirmation: string;
}

export interface ModulePageClient {
  /** Runs a read like `kiln-equipment.pickups` on the `kiln-equipment/pickups` page. */
  readonly pageQuery: (page: string, call: string, input: Json) => Promise<Json>;
  /** Checks a proposal like `kiln-equipment.collect` without running the action. */
  readonly reviewModuleAction: (
    page: string,
    call: string,
    input: JsonObject,
  ) => Promise<ModuleActionReview>;
  /** After staff confirm, pass the unchanged review back to run the action once. */
  readonly confirmModuleAction: (review: ModuleActionReview) => Promise<Json>;
}

export interface BrowserClient extends ModulePageClient {
  /** Asks the Runtime as the signed-in member of staff, with their current permissions. */
  readonly call: <Name extends keyof Calls>(
    call: Name,
    input: Calls[Name]["input"],
    options?: CallOptions,
  ) => Promise<Calls[Name]["output"]>;
  /** Starts or finishes sign-in, accepts an invitation or resets a password. */
  readonly signIn: <Name extends keyof SignIn>(
    call: Name,
    input: SignIn[Name]["input"],
  ) => Promise<SignIn[Name]["output"]>;
}
