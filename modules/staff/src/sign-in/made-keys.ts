import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/*
 * Checking a password takes much work on purpose, and in the site's object nobody else gets an
 * answer meanwhile. On 26 Dec 2026, 100 attempts at once held an object for 6 to 8 seconds, also
 * when it asked another Worker for the work, because that one ran in its place. So the Worker in
 * front does it: the object answers which keys it needs, and gets the same request again with them.
 */

/** A password that has to be made into a key, with its salt. */
const WantedKey = Schema.Struct({ password: Schema.String, salt: Schema.String });
export type WantedKey = typeof WantedKey.Type;
const MadeKey = Schema.Struct({ salt: Schema.String, key: Schema.String });
type MadeKey = typeof MadeKey.Type;

/**
 * Says that the body has the keys that the object needs, with the salts that it keeps. The Worker in
 * front never passes such an answer on.
 */
export const wantedKeysHeader = "Pakshi-Wanted-Keys";
/**
 * Only the Worker in front sets it, and takes away what somebody else sent under this name. An empty
 * list says that it can make keys and send this request again. Without the header it can't, and then
 * nothing may ask for them.
 */
export const madeKeysHeader = "Pakshi-Made-Keys";
/** In bytes. Whatever has a password in it is shorter: an address or a link, and two passwords. */
export const mostWithPassword = 16_384;

const WantedKeys = Schema.fromJsonString(Schema.Array(WantedKey));
const MadeKeys = Schema.fromJsonString(Schema.Array(MadeKey));

export const askForKeys = (wanted: readonly WantedKey[]) =>
  new Response(Schema.encodeSync(WantedKeys)(wanted), { headers: { [wantedKeysHeader]: "1" } });

export const readMadeKeys = ({ headers }: Request): readonly MadeKey[] | null =>
  Option.getOrNull(Schema.decodeUnknownOption(MadeKeys)(headers.get(madeKeysHeader)));

export const newSalt = () => randomBytes(16).toString("hex");

/** With the numbers of Better Auth, whose hashes these are. */
const makeKey = ({ password, salt }: WantedKey) =>
  new Promise<MadeKey>((resolve, reject) => {
    const cost = { N: 16_384, r: 16, p: 1, maxmem: 2 ** 26 };
    scrypt(password.normalize("NFKC"), salt, 64, cost, (error, key) => {
      if (error) reject(error);
      else resolve({ salt, key: key.toString("hex") });
    });
  });

/** What the table keeps of a password. */
export const hashOf = ({ salt, key }: MadeKey) => `${salt}:${key}`;
export const saltOf = (hash: string) => hash.split(":", 1)[0] ?? "";

export const isMadeFor = (hash: string) => (made: MadeKey) => {
  const [ours, theirs] = [Buffer.from(hashOf(made)), Buffer.from(hash)];
  return ours.byteLength === theirs.byteLength && timingSafeEqual(ours, theirs);
};

/** For the Worker in front of the object. `ask` sends the request with a value of `madeKeysHeader`. */
export async function withMadeKeys(ask: (keys: string) => Promise<Response>) {
  const answer = await ask(Schema.encodeSync(MadeKeys)([]));
  if (!answer.headers.has(wantedKeysHeader)) return answer;
  const wanted = Schema.decodeSync(WantedKeys)(await answer.text());
  const made: MadeKey[] = [];
  for (const one of wanted) made.push(await makeKey(one));
  return ask(Schema.encodeSync(MadeKeys)(made));
}
