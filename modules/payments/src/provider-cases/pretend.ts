import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";

/** Answers as a provider's API is documented to, and remembers what it did. */
export interface PretendCompany {
  readonly answer: (request: Request) => Promise<Response>;
  /** The buyer pays on the provider's page. `false` if the page is closed. */
  readonly pay: (checkout: string) => boolean;
  /** How many payments there are for this checkout or charge, paid or not. */
  readonly payments: (id: string) => number;
  /** The amount that the API was asked for, as it was written there. */
  readonly amountOf: (checkout: string) => string;
  /** What it sends when somebody paid, unless it sends nothing. */
  readonly notice?: (checkout: string) => Promise<{ headers: Headers; body: string }>;
  /** All that it has given back, if it does that for a provider. */
  readonly refunds?: readonly unknown[];
}

/**
 * `lost`: the company does what it is asked, and the answer never arrives. `unreachable`: it never
 * hears the question. Only questions that change something are affected.
 */
type Line = "fine" | "lost" | "unreachable";

/** The way to a pretend company, which a test can cut. */
export class Connection {
  line: Line = "fine";
  /** Runs before the question with this number arrives, counted from 1. */
  before: { question: number; run: () => void } | null = null;
  questions = 0;
  readonly #company: PretendCompany;
  #cut = Promise.withResolvers<void>();

  constructor(company: PretendCompany) {
    this.#company = company;
  }

  /** Runs what a provider does against the company, at a time that stands still. */
  readonly run = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runPromise(
      TestClock.setTime(now.getTime()).pipe(
        Effect.andThen(effect),
        Effect.provideService(FetchHttpClient.Fetch, this.#fetch),
        Effect.provide(TestClock.layer()),
      ),
    );

  /** The error of something that must fail. If the line is cut, time passes until it gives up. */
  readonly fail = <A, E>(effect: Effect.Effect<A, E>) => {
    this.#cut = Promise.withResolvers();
    return this.run(
      Effect.gen({ self: this }, function* () {
        const cut = Effect.promise(() => this.#cut.promise).pipe(
          Effect.andThen(TestClock.adjust("1 minute")),
          Effect.andThen(Effect.never),
        );
        return yield* Effect.raceFirst(
          Effect.flip(effect),
          this.line === "fine" ? Effect.never : cut,
        );
      }),
    );
  };

  readonly #fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    this.questions += 1;
    if (this.before?.question === this.questions) this.before.run();
    if (this.line === "fine" || request.method === "GET") return this.#company.answer(request);
    if (this.line === "lost") await this.#company.answer(request);
    this.#cut.resolve();
    return new Promise<Response>(() => {});
  };
}

export const now = new Date("2026-12-25T10:00:00Z");
