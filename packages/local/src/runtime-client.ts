import {
  deployerKeyMinutes,
  newDeployerKey,
  type OutgoingEmail,
  type SiteDefinition,
} from "@repo/definition";

export interface Connection {
  /** Reaches the Runtime at its own address, where staff work and a deployment asks. */
  readonly send: (request: Request) => Promise<Response>;
  readonly address: string;
  /** Runs statements in the Runtime's database. */
  readonly write: (statements: readonly string[]) => Promise<object>;
}

/** Asks a Runtime on this computer what only a deployment, a test or a developer may ask. */
export interface RuntimeClient {
  /** Makes this definition live. It throws with the reason if it can't work. `now` sets the clock first. */
  readonly use: (definition: SiteDefinition, options?: { readonly now?: Date }) => Promise<void>;
  /** With this key, the Runtime takes orders as from a deployment. It is another one after a while. */
  readonly deployerKey: () => Promise<string>;
  /** What the site has sent, the oldest first, after the first `skip` ones. */
  readonly emails: (skip?: number) => Promise<readonly OutgoingEmail[]>;
  /** Signs in to the site's own account, and gives the value of the session's cookie. */
  readonly signIn: (accountId: string) => Promise<string>;
  /** Does what a buyer does on the payment page, and says where they come back to. */
  readonly pay: (
    url: string,
    outcome: "paid" | "declined" | "cancelled",
  ) => Promise<{ returnedTo: string }>;
  /** Gives all of a payment back. */
  readonly refund: (payment: string) => Promise<void>;
  /** The simulated bank refuses renewals from now on. */
  readonly declineRenewals: () => Promise<void>;
  /** Runs the jobs that are due. */
  readonly settle: () => Promise<void>;
  /** When something falls due next, in milliseconds since 1970. */
  readonly nextTime: () => Promise<number>;
  /**
   * Moves the clock there in one step and runs what is due then. It says when something falls due next,
   * in milliseconds since 1970.
   */
  readonly stepTo: (time: Date) => Promise<number>;
  /** Moves the clock, and runs what falls due on the way. */
  readonly advanceTo: (time: Date) => Promise<void>;
  /** Asks what Studio asks, as the developer who is signed in there. */
  readonly askAsStaff: (path: string, init: RequestInit) => Promise<Response>;
}

/** Opens Studio as an owner, without a password. It works on this computer only. */
export const studioOf = (address: string) => new URL("/simulation/studio", address).href;

/** Nothing may ever fall due. */
const timeIn = (answer: string): number => JSON.parse(answer).at ?? Infinity;

export function connectToRuntime({ send, address, write }: Connection): RuntimeClient {
  let known = { key: "", until: 0 };
  /** The Runtime takes orders from whoever can write into its database, as when it is deployed. */
  const deployerKey = async () => {
    if (known.until > Date.now()) return known.key;
    const { key, statements } = await newDeployerKey();
    await write(statements);
    known = { key, until: Date.now() + deployerKeyMinutes * 60_000 };
    return key;
  };

  const ask = async (method: "GET" | "POST", path: string, body?: string) => {
    const response = await send(
      new Request(new URL(path, address), {
        method,
        headers: { Authorization: `Bearer ${await deployerKey()}` },
        ...(body !== undefined && { body }),
      }),
    );
    const answer = await response.text();
    if (response.status === 422) throw new Error(JSON.parse(answer).refused);
    if (!response.ok) throw new Error(`The local Runtime failed at ${path}. ${answer}`);
    return answer;
  };
  const post = (path: string, body?: string) => ask("POST", path, body);

  let signedIn: Promise<string> | undefined;
  const signInAsStaff = async () => {
    const response = await send(new Request(studioOf(address), { redirect: "manual" }));
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  };

  const moveTo = async (how: "step" | "advance", time: Date) => {
    const answer = await post(`/simulation/${how}`, JSON.stringify({ to: time.getTime() }));
    // On the way, the Runtime may have deleted the session of an earlier day.
    signedIn = undefined;
    return answer;
  };

  return {
    deployerKey,
    use: async (definition, { now } = {}) => {
      const prepared = await post("/deploy/prepare", JSON.stringify(definition));
      if (now) await post("/simulation/start", JSON.stringify({ to: now.getTime() }));
      await post("/deploy/activate", prepared);
    },
    emails: async (skip = 0) => JSON.parse(await ask("GET", `/simulation/emails?skip=${skip}`)),
    signIn: (accountId) => post("/simulation/sign-in", JSON.stringify({ account: accountId })),
    pay: async (url, outcome) =>
      JSON.parse(await post("/simulation/pay", JSON.stringify({ url, outcome }))),
    async refund(payment) {
      await post("/simulation/refund", JSON.stringify({ payment }));
    },
    async declineRenewals() {
      await post("/simulation/decline-renewals");
    },
    async settle() {
      await post("/simulation/settle");
    },
    nextTime: async () => timeIn(await ask("GET", "/simulation/next")),
    stepTo: async (time) => timeIn(await moveTo("step", time)),
    async advanceTo(time) {
      await moveTo("advance", time);
    },
    async askAsStaff(path, init) {
      signedIn ??= signInAsStaff();
      const headers = { Origin: new URL(address).origin, Cookie: await signedIn };
      return send(new Request(new URL(path, address), { ...init, headers }));
    },
  };
}
