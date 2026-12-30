import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";

/** A payment company for a test. It answers as its documentation says, and remembers what it did. */
export interface PretendCompany {
  /** Gets every request of the provider. */
  readonly answer: (request: Request) => Promise<Response>;
  /** A buyer pays on the company's page. `false` if nobody can any more. */
  readonly pay: (checkout: string) => boolean;
  /** A buyer pays, and the money is still on its way. For a company where that can happen. */
  readonly payLater?: (checkout: string) => boolean;
  /** The bank refuses the buyer's card. For a company that says so. */
  readonly decline?: (checkout: string) => boolean;
  /** How many payments there are for the `id` of a checkout or a charge, paid or not. */
  readonly payments: (id: string) => number;
  /** The amount in the request for a checkout, as it was written there. */
  readonly amountOf: (checkout: string) => string;
  /** The message that it sends when somebody has paid. For a provider with `notices`. */
  readonly notice?: (checkout: string) => Promise<{ headers: Headers; body: string }>;
  /**
   * All that it has given back. For a provider with `refunds`. A refund can start pending.
   * Have the company settle it by the time the provider looks it up after the retries.
   */
  readonly refunds?: readonly unknown[];
}

/**
 * `lost`: the company does what it is asked, and the answer never arrives. `unreachable`: it never
 * hears the question. `broken`: it answers 500 and does nothing. Only questions that change something
 * are affected.
 */
type Line = "fine" | "lost" | "unreachable" | "broken";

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
          this.line === "lost" || this.line === "unreachable" ? cut : Effect.never,
        );
      }),
    );
  };

  readonly #fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    this.questions += 1;
    if (this.before?.question === this.questions) this.before.run();
    if (this.line === "fine" || request.method === "GET") return this.#company.answer(request);
    if (this.line === "broken") return new Response("Something went wrong", { status: 500 });
    if (this.line === "lost") await this.#company.answer(request);
    this.#cut.resolve();
    return new Promise<Response>(() => {});
  };
}

export const now = new Date("2026-12-25T10:00:00Z");
