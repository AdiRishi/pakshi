import type { Problem, Unavailable } from "@repo/module/site";
import type { NotFoundError } from "@tanstack/react-router";

import type { SiteDefinition } from "../definition/site-definition.ts";
import type { OwnAccountOf, Person } from "../features/accounts.ts";
import type { RefusalCode } from "../refusal.ts";
import type { RegisteredDefinition } from "../register.ts";
import type { about } from "./call.ts";
import type { Args, FieldsOf, InputOf, InputProblems } from "./input.ts";

export type Awaitable<T> = T | PromiseLike<T>;
declare const kind: unique symbol;

// The compiler prints every parameter of these types, and so each brings a sentence for the mistake
// that people make with it.

export interface PageFunction<Kind extends "query" | "action", Input, Output> {
  (...input: Args<Input>): Promise<Output>;
  readonly [about]: { readonly kind: Kind };
}

/** What `query` makes. Call it in a loader, as in `loader: () => upcoming()`, or with `useQuery` in a component. */
export interface Query<
  Input,
  Output,
  _Advice extends string = "useQuery reads a query. Run an action with useAction or <ActionForm>.",
> extends PageFunction<"query", Input, Output> {}

/** What `action` makes. Give it to `useAction` or `<ActionForm>`, or call it in a test. */
export interface Action<
  Input,
  Result,
  Codes extends string = never,
  _Advice extends string =
    "useAction and <ActionForm> run an action. Read a query in a loader or with useQuery.",
> extends PageFunction<"action", Input, Answer<Result, Codes>> {}

/** Where the visitor goes next. Return it from an action. */
export interface Go {
  readonly [kind]: "go";
}

type PageRefusalCode =
  | RefusalCode
  /** The visitor has to sign in first. */
  | "sign_in"
  /** Something broke, or the connection did. Only the browser gets it: in a test, the error is thrown. */
  | "failed";

export interface Refused<Codes extends string> {
  readonly ok: false;
  readonly code: PageRefusalCode | Codes;
  /** For the visitor, in their language. */
  readonly message: string;
  /** What is wrong, by the name of the input. Empty when no input is to blame. */
  readonly fields: { readonly [name: string]: string };
}

export type ActionValue<Result> = Exclude<Result, Go>;

export interface DataAnswer<Value> {
  readonly ok: true;
  readonly go: null;
  readonly value: Value;
}

type WithValue<Value> = [Value] extends [never] ? never : DataAnswer<Value>;

export interface Redirect {
  readonly ok: true;
  /** The destination the browser follows. */
  readonly go: string;
  readonly value: undefined;
}

// A generic caller can accept any result. A payment can return a more specific Go.
type RedirectOf<Result> = Go extends Result ? Redirect : Result extends Go ? Redirect : never;

/** A refusal, a redirect the browser follows, or the data returned by `run`. */
export type Answer<
  Result,
  Codes extends string = never,
  _Advice extends string = "Check answer.ok, then answer.go. A redirect has no value.",
> = WithValue<ActionValue<Result>> | RedirectOf<Result> | Refused<Codes>;

/** One sentence for every language, or one for each: `{ en: "Too late.", fr: "Trop tard." }`. */
export type WrittenRefusals = {
  readonly [code: string]:
    | string
    | { readonly [L in RegisteredDefinition["languages"][number]]: string };
};

/** What is wrong, by the name of the input. */
interface Wrong {
  readonly [name: string]: string;
}
/**
 * Stops the action with one of its own `refusals`, or with "not_found" or "sign_in", which Pakshi words
 * itself. Nothing after it runs. An object says what is wrong with each input, as in
 * `refuse("wrong", { email: "Nobody here has this address." })`. With a code of your own, a text takes
 * the place of the written sentence, for what only this moment knows:
 * `refuse("full", "There are only 2 places left.")`. The visitor reads it, so write it in their language.
 */
export type Refuse<X> = <Code extends (keyof X & string) | "not_found" | "sign_in">(
  code: Code,
  why?: Wrong | (Code extends keyof X ? string : never),
) => never;

type Visitor = OwnAccountOf<RegisteredDefinition>;
type Signed<G> = {
  readonly account: boolean extends G
    ? (SiteDefinition extends RegisteredDefinition ? Person : Visitor) | undefined
    : G extends true
      ? Visitor
      : Unavailable<"Say signedIn: true on this query or action. Pakshi then asks before run, and run gets the account.">;
};

interface OtherNames {
  /** @deprecated */ handler?: Problem<"The function is called run: { run: async ({ input }) => ... }.">;
  /** @deprecated */ args?: Problem<"What the page passes is called input: { input: { slug: field.text() }, run: ... }.">;
  /** @deprecated */ validator?: Problem<"Describe the input with field, as in { input: { slug: field.text() }, run: ... }. Pakshi checks it.">;
}

type Later = PromiseLike<unknown> | AsyncIterable<unknown> | ReadableStream<unknown>;
type IsAny<T> = 0 extends 1 & T ? true : false;
/** The names under which an answer has something that isn't there yet, a few steps deep. */
type LaterIn<T, Steps extends 0[] = [0, 0, 0]> = Steps extends [0, ...infer Rest extends 0[]]
  ? IsAny<T> extends true
    ? never
    : T extends string | number | boolean | null | undefined | Date | Blob
      ? never
      : T extends readonly (infer Item)[]
        ? LaterIn<Item, Rest>
        : {
            [K in keyof T]-?: [T[K]] extends [never]
              ? never
              : IsAny<T[K]> extends true
                ? never
                : T[K] extends Later
                  ? K
                  : LaterIn<T[K], Rest>;
          }[keyof T]
  : never;
/** What `run` returned, or a sentence for whoever uses it if a part of it is still on its way. */
export type Answered<R> = [LaterIn<R>] extends [never]
  ? R
  : Problem<`${LaterIn<R> & string} in this answer is a promise or a stream. Await it, or make it a query of its own.`>;

export interface QueryOptions<I, R, G> extends OtherNames {
  /** What the page passes, described with `field`. */
  input?: InputProblems<I>;
  /** Only for somebody who is signed in. Pakshi asks before `run`, and sends anybody else to sign in and back. */
  signedIn?: G;
  /** Gets the `input`, and the `account` with `signedIn: true`. What it returns goes to the page. */
  run: (call: { readonly input: InputOf<FieldsOf<I>> } & Signed<G>) => Awaitable<R | NotFoundError>;
  /** @deprecated */ cache?: Problem<"Remove cache. Pakshi keeps what staff published by itself, for each language and currency, and clears it when they publish.">;
}

export interface ActionOptions<I, R, X, G> extends OtherNames {
  /** What the page passes, described with `field`. Pakshi checks it, and `<ActionForm>` shows what is wrong beside each input. */
  input?: InputProblems<I>;
  /**
   * Only for somebody who is signed in. Pakshi asks before `run`, so nothing has happened yet for
   * anybody else: they sign in, and the action is done with what they typed.
   */
  signedIn?: G;
  /**
   * Reasons of your own to say no, each with the sentence for the visitor:
   * `{ too_late: "Bookings close an hour before." }`. With one of Pakshi's codes, it stands in place of
   * Pakshi's sentence: `{ full: "The last place has just gone." }`. That for `sign_in` stands on the
   * sign-in page and says what goes on afterwards: `{ sign_in: "Sign in, and your place is booked." }`.
   */
  refusals?: X;
  /** How often one visitor may do it. More is refused as "too_many". */
  limit?: { readonly times: number; readonly per: "minute" | "hour" | "day" };
  /**
   * Say `false` for something that the page doesn't show, such as how far somebody has watched. The page
   * then keeps its data. Otherwise it reads everything again, also after a refusal: "full" is often news.
   */
  refresh?: boolean;
  /** Gets the `input`, `refuse`, and the `account` with `signedIn: true`. Return `go(...)` to lead the visitor on. */
  run: (
    call: { readonly input: InputOf<FieldsOf<I>>; readonly refuse: Refuse<X> } & Signed<G>,
  ) => Awaitable<R | NotFoundError>;
}
