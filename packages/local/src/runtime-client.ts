import { type SiteDefinition } from "@repo/definition";
import type { DeploymentApi, SimulationApi } from "@repo/definition/deployment-api";
import { deployerKeyMinutes, newDeployerKey, studioPath } from "@repo/definition/hosting";
import { type OutgoingEmail } from "@repo/definition/wire";

// Only the types of the contract, so that the tests of a site don't load Effect.
type Deployment = (typeof DeploymentApi)["groups"]["deployment"]["endpoints"];
type Simulation = (typeof SimulationApi)["groups"]["simulation"]["endpoints"];
type Endpoint = Deployment[keyof Deployment] | Simulation[keyof Simulation];
type Called<Method, Path> = Extract<Endpoint, { readonly method: Method; readonly path: Path }>;
type PathOf<Method> = Extract<Endpoint, { readonly method: Method }>["path"];
type Payload<Path> = Called<"POST", Path>["~Payload"]["Type"];
type Answer<Method, Path> = Called<Method, Path>["~Success"]["Type"];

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
export const studioOf = (address: string) => new URL(studioPath, address).href;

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
        headers: {
          Authorization: `Bearer ${await deployerKey()}`,
          "Content-Type": "application/json",
        },
        ...(body !== undefined && { body }),
      }),
    );
    const answer = await response.text();
    if (response.status === 422) throw new Error(JSON.parse(answer).refused);
    if (!response.ok) throw new Error(`The local Runtime failed at ${path}. ${answer}`);
    return answer ? JSON.parse(answer) : undefined;
  };
  const get = <const Path extends PathOf<"GET">>(
    path: Path,
    query: { readonly [name: string]: string } = {},
  ): Promise<Answer<"GET", Path>> => ask("GET", `${path}?${new URLSearchParams(query).toString()}`);
  const post = <const Path extends PathOf<"POST">>(
    path: Path,
    ...[payload]: [Payload<Path>] extends [never] ? [] : [payload: Payload<Path>]
  ): Promise<Answer<"POST", Path>> => ask("POST", path, JSON.stringify(payload));

  let signedIn: Promise<string> | undefined;
  const signInAsStaff = async () => {
    const response = await send(new Request(studioOf(address), { redirect: "manual" }));
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  };
  /** When the clock moves, the Runtime may delete the session of an earlier day. */
  const forgetStaff = () => {
    signedIn = undefined;
  };

  return {
    deployerKey,
    use: async (definition, { now } = {}) => {
      const prepared = await post("/deploy/prepare", definition);
      if (now) await post("/simulation/start", { to: now.getTime() });
      await post("/deploy/activate", prepared);
    },
    emails: (skip = 0) => get("/simulation/emails", { skip: String(skip) }),
    signIn: (account) => post("/simulation/sign-in", { account }),
    pay: (url, outcome) => post("/simulation/pay", { url, outcome }),
    refund: (payment) => post("/simulation/refund", { payment }),
    declineRenewals: () => post("/simulation/decline-renewals"),
    settle: () => post("/simulation/settle"),
    nextTime: async () => (await get("/simulation/next")).at ?? Infinity,
    async stepTo(time) {
      const { at } = await post("/simulation/step", { to: time.getTime() });
      forgetStaff();
      return at ?? Infinity;
    },
    async advanceTo(time) {
      await post("/simulation/advance", { to: time.getTime() });
      forgetStaff();
    },
    async askAsStaff(path, init) {
      signedIn ??= signInAsStaff();
      const headers = { Origin: new URL(address).origin, Cookie: await signedIn };
      return send(new Request(new URL(path, address), { ...init, headers }));
    },
  };
}
