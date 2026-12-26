import { connectionBroke } from "./offline.ts";

const signInPath = "/pakshi/sign-in/passkey";
const newPath = "/pakshi/account/passkey";

/** What the Runtime answers a script at these two addresses. */
interface Answered {
  /** What the browser asks its owner with, as JSON. */
  readonly options?: string;
  /** Where to go on. */
  readonly to?: string;
  readonly isAdded?: boolean;
  /** Sentences for the visitor, in their language. */
  readonly failed?: string;
  /** This phone or computer has one already. */
  readonly there?: string;
}

/** What came of it. `problem` is `null` if the visitor has changed their mind. */
export type Outcome =
  | { readonly to: string }
  | { readonly isAdded: true }
  | { readonly problem: string | null };

/** Whether this browser can write what the server reads. Without a safe connection none can. */
export const hasPasskeys = () =>
  "PublicKeyCredential" in globalThis && "parseRequestOptionsFromJSON" in PublicKeyCredential;

async function ask(path: string, values: Readonly<Record<string, string>>) {
  const body = new FormData();
  for (const [name, value] of Object.entries(values)) body.set(name, value);
  const response = await fetch(path, { method: "POST", body });
  // SAFETY: The Runtime answers these addresses in no other form.
  return (await response.json()) as Answered;
}

const outcomeOf = ({ to, isAdded, failed = connectionBroke() }: Answered): Outcome => {
  if (to !== undefined) return { to };
  return isAdded ? { isAdded } : { problem: failed };
};

/** Why the browser gave none. Whoever closes its window knows why, and so does a page that has moved on. */
function whyNone<Thrown>(error: Thrown, { failed, there }: Answered) {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "AbortError") return null;
  return (name === "InvalidStateError" ? there : failed) ?? null;
}

/** What the server reads of it. A browser adds what nobody asked for, and the server takes no long answer. */
function answerOf(used: PublicKeyCredential) {
  const { id, rawId, type, response } = used.toJSON();
  const names = ["clientDataJSON", "authenticatorData", "signature", "transports"];
  const needed = Object.entries(response).filter(([name]) => names.includes(name));
  return JSON.stringify({ id, rawId, type, response: Object.fromEntries(needed) });
}

/** Two steps: the server's question to the owner of this phone or computer, and their answer. */
async function inTwoSteps(
  path: string,
  returnTo: string,
  use: (options: string) => Promise<Credential | null>,
): Promise<Outcome> {
  const asked = await ask(path, { returnTo });
  if (asked.options === undefined) return outcomeOf(asked);
  let used: Credential | null;
  try {
    used = await use(asked.options);
  } catch (error) {
    return { problem: whyNone(error, asked) };
  }
  if (!(used instanceof PublicKeyCredential)) return { problem: null };
  return outcomeOf(await ask(path, { returnTo, answer: answerOf(used) }));
}

const signIn = (
  returnTo: string,
  how: Pick<CredentialRequestOptions, "mediation" | "signal"> = {},
) =>
  inTwoSteps(signInPath, returnTo, async (options) => {
    how.signal?.throwIfAborted();
    const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(JSON.parse(options));
    const asked = navigator.credentials.get({ ...how, publicKey });
    // Some browsers say that they can offer one, and then can't.
    return how.mediation === "conditional" ? asked.catch(() => null) : asked;
  });

const orBroke = <Thrown>(error: Thrown): Outcome => {
  console.error(error);
  return { problem: connectionBroke() };
};

export const signInWithPasskey = (returnTo: string) => signIn(returnTo).catch(orBroke);

/**
 * Lets the browser offer one in the field for the address, until `signal` ends it. Nobody has asked for
 * that, so nobody hears of it if it can't be, as in a preview. `null` says that nothing came of it.
 */
export async function offerPasskey(returnTo: string, signal: AbortSignal): Promise<Outcome | null> {
  if (!(await PublicKeyCredential.isConditionalMediationAvailable())) return null;
  const outcome = await signIn(returnTo, { mediation: "conditional", signal }).catch(() => null);
  return signal.aborted ? null : outcome;
}

export const addPasskey = (returnTo: string) =>
  inTwoSteps(newPath, returnTo, async (options) => {
    const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(JSON.parse(options));
    return navigator.credentials.create({ publicKey });
  }).catch(orBroke);
